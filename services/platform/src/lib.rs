//! Accounts and authoritative race results. Clients may only read their own history.
mod accounts;
mod google;
mod session;

use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use redis::aio::{ConnectionManager, ConnectionManagerConfig};
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::{postgres::PgPoolOptions, PgPool};
use std::{env, net::SocketAddr, sync::Arc, time::Duration};
use tokio::sync::Semaphore;

#[derive(Clone)]
pub struct Platform {
    db: PgPool,
    redis: ConnectionManager,
    origin: HeaderValue,
    secure: bool,
    google: Option<Arc<google::Google>>,
    hashing: Arc<Semaphore>,
}

#[derive(Debug)]
struct Error(StatusCode, &'static str);
type Api<T> = Result<T, Error>;
const UNAVAILABLE: Error = Error(
    StatusCode::SERVICE_UNAVAILABLE,
    "账号服务暂不可用，请稍后重试",
);
const UNAUTHORIZED: Error = Error(StatusCode::UNAUTHORIZED, "请先登录");
const THROTTLED: Error = Error(StatusCode::TOO_MANY_REQUESTS, "请求过于频繁，请稍后再试");

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}

impl From<sqlx::Error> for Error {
    fn from(_: sqlx::Error) -> Self {
        UNAVAILABLE
    }
}
impl From<redis::RedisError> for Error {
    fn from(_: redis::RedisError) -> Self {
        UNAVAILABLE
    }
}

#[derive(Serialize)]
struct User {
    id: String,
    email: String,
    nickname: String,
}

impl From<(String, String, String)> for User {
    fn from((id, email, nickname): (String, String, String)) -> Self {
        Self {
            id,
            email,
            nickname,
        }
    }
}

impl Platform {
    pub async fn connect() -> anyhow::Result<Self> {
        let origin = reqwest::Url::parse(&env::var("APP_ORIGIN")?)?;
        anyhow::ensure!(
            matches!(origin.scheme(), "http" | "https")
                && origin.host().is_some()
                && origin.path() == "/"
                && origin.query().is_none()
                && origin.fragment().is_none()
                && origin.username().is_empty()
                && origin.password().is_none(),
            "APP_ORIGIN 必须是完整的前端源地址，例如 http://localhost:5173"
        );
        let google = env::var("GOOGLE_CLIENT_ID")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(|id| google::Google::new(id.trim().to_owned()).map(Arc::new))
            .transpose()?;
        let client = redis::Client::open(env::var("REDIS_URL")?)?;
        let config = ConnectionManagerConfig::new()
            .set_connection_timeout(Duration::from_secs(3))
            .set_response_timeout(Duration::from_secs(2))
            .set_number_of_retries(2);
        let redis = ConnectionManager::new_with_config(client, config).await?;
        let db = PgPoolOptions::new()
            .max_connections(12)
            .acquire_timeout(Duration::from_secs(4))
            .connect(&env::var("DATABASE_URL")?)
            .await?;
        let mut tx = db.begin().await?;
        sqlx::raw_sql(include_str!("schema.sql"))
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(Self {
            db,
            redis,
            google,
            origin: origin.origin().ascii_serialization().parse()?,
            secure: origin.scheme() == "https",
            hashing: Arc::new(Semaphore::new(4)),
        })
    }

    pub fn router(&self) -> Router {
        Router::new()
            .route("/api/auth/register", post(accounts::register))
            .route("/api/auth/login", post(accounts::login))
            .route("/api/auth/google", post(google::login))
            .route("/api/auth/logout", post(session::logout))
            .route("/api/auth/me", get(session::me))
            .route("/api/health", get(health))
            .route("/api/results", get(results))
            .layer(DefaultBodyLimit::max(16 * 1024))
            .layer(middleware::from_fn_with_state(self.clone(), protect))
            .with_state(self.clone())
    }

    /// Caller must check the websocket Origin before accepting a browser upgrade.
    pub async fn user_id(&self, headers: &HeaderMap) -> Option<String> {
        self.session(headers).await.ok().flatten()
    }

    /// Only the simulation server supplies these rows. A DNF has finish_seconds=0.
    /// One statement commits the entire batch. Retrying cannot replace a previous placement.
    pub async fn save_results(
        &self,
        match_id: &str,
        results: &[(String, i32, f64)],
    ) -> anyhow::Result<()> {
        if results.is_empty() {
            return Ok(());
        }
        anyhow::ensure!(
            !match_id.is_empty()
                && results.iter().all(|(id, rank, secs)| !id.is_empty()
                    && *rank > 0
                    && secs.is_finite()
                    && *secs >= 0.0),
            "无效赛果"
        );
        let users: Vec<_> = results.iter().map(|r| &r.0).collect();
        let ranks: Vec<_> = results.iter().map(|r| r.1).collect();
        let times: Vec<_> = results.iter().map(|r| r.2).collect();
        sqlx::query(
            "INSERT INTO rro_results(match_id,user_id,rank,finish_seconds)
             SELECT $1, * FROM UNNEST($2::text[], $3::int[], $4::float8[])
             ON CONFLICT (match_id, user_id) DO NOTHING",
        )
        .bind(match_id)
        .bind(&users)
        .bind(&ranks)
        .bind(&times)
        .execute(&self.db)
        .await?;
        Ok(())
    }
}

async fn protect(State(platform): State<Platform>, req: Request, next: Next) -> Api<Response> {
    if req.method() == Method::POST {
        // No cross-origin POSTs, including login CSRF. Do not trust proxy-supplied Host/XFF.
        if req.headers().get(header::ORIGIN) != Some(&platform.origin) {
            return Err(Error(StatusCode::FORBIDDEN, "请求来源不匹配"));
        }
        if let Some(ConnectInfo(peer)) = req.extensions().get::<ConnectInfo<SocketAddr>>() {
            platform
                .limit("source", &peer.ip().to_string(), 120)
                .await?;
        }
    }
    let mut response = next.run(req).await;
    if response.status().is_client_error()
        && !response
            .headers()
            .get(header::CONTENT_TYPE)
            .is_some_and(|h| h.as_bytes().starts_with(b"application/json"))
    {
        response = Error(response.status(), "请求格式不正确").into_response();
    }
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

async fn health(State(platform): State<Platform>) -> (StatusCode, Json<Value>) {
    let mut redis = platform.redis;
    let postgres = async { sqlx::query("SELECT 1").execute(&platform.db).await.is_ok() };
    let cache = async {
        redis::cmd("PING")
            .query_async::<String>(&mut redis)
            .await
            .is_ok()
    };
    let (postgres, redis) = tokio::join!(postgres, cache);
    let ok = postgres && redis;
    (
        if ok {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        Json(json!({ "ok":ok, "postgres":postgres, "redis":redis })),
    )
}

async fn results(State(platform): State<Platform>, headers: HeaderMap) -> Api<Json<Value>> {
    let id = platform.session(&headers).await?.ok_or(UNAUTHORIZED)?;
    let rows = sqlx::query_as::<_,(String, i32, f64, String)>(
        "SELECT match_id, rank, finish_seconds, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')
         FROM rro_results WHERE user_id=$1 ORDER BY created_at DESC, match_id LIMIT 50"
    ).bind(id).fetch_all(&platform.db).await?;
    let results: Vec<_> = rows
        .into_iter()
        .map(|(id, rank, secs, created)| {
            json!({
                "matchId":id, "rank":rank, "finishSeconds":secs, "createdAt":created
            })
        })
        .collect();
    Ok(Json(json!({ "results": results })))
}
