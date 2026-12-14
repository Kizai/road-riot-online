//! Accounts and authoritative race results. Clients may only read their own history.
mod accounts;
mod garage;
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
    origins: Vec<HeaderValue>,
    replay: Arc<Semaphore>,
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

fn allowed_origins(mut origin: reqwest::Url) -> anyhow::Result<Vec<HeaderValue>> {
    let mut values = vec![origin.origin().ascii_serialization().parse()?];
    let other = match origin.host_str() {
        Some("localhost") => "127.0.0.1",
        Some("127.0.0.1") => "localhost",
        _ => return Ok(values),
    };
    origin.set_host(Some(other))?;
    values.push(origin.origin().ascii_serialization().parse()?);
    Ok(values)
}
impl Platform {
    pub fn accepts(&self, headers: &HeaderMap) -> bool {
        headers
            .get(header::ORIGIN)
            .is_some_and(|o| self.origins.contains(o))
    }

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
            origins: allowed_origins(origin.clone())?,
            replay: Arc::new(Semaphore::new(2)),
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
            .route("/api/garage", get(garage::view).post(garage::purchase))
            .route("/api/solo/start", post(garage::start))
            .route(
                "/api/solo/finish",
                post(garage::finish).layer(DefaultBodyLimit::max(340000)),
            )
            .route("/api/health", get(health))
            .route("/api/results", get(results))
            .route("/api/leaderboard", get(leaderboard))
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
        route: u32,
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
            "WITH fresh AS (INSERT INTO rro_results(match_id,user_id,rank,finish_seconds)
             SELECT $1, * FROM UNNEST($2::text[], $3::int[], $4::float8[])
             ON CONFLICT (match_id,user_id) DO NOTHING RETURNING user_id, rank, finish_seconds)
             , scored AS (
                SELECT user_id, round(finish_seconds*1000)::int AS ms,
                    CASE WHEN rank<=3 THEN 300 ELSE 200 END AS reward
                FROM fresh WHERE finish_seconds>0
             ), paid AS (
                UPDATE rro_users u SET credits=credits+s.reward,earned=earned+s.reward
                FROM scored s WHERE s.user_id=u.id
             )
             INSERT INTO rro_best(route,user_id,millis,online)
             SELECT $5, user_id, ms, true FROM scored
             ON CONFLICT(route,user_id) DO UPDATE SET millis=EXCLUDED.millis,online=true
             WHERE EXCLUDED.millis<rro_best.millis",
        )
        .bind(match_id)
        .bind(&users)
        .bind(&ranks)
        .bind(&times)
        .bind(route as i32)
        .execute(&self.db)
        .await?;
        Ok(())
    }
}

async fn protect(State(platform): State<Platform>, req: Request, next: Next) -> Api<Response> {
    if req.method() == Method::POST {
        // No cross-origin POSTs, including login CSRF. Do not trust proxy-supplied Host/XFF.
        if !platform.accepts(req.headers()) {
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

#[derive(serde::Deserialize)]
struct Board {
    route: Option<u32>,
}

async fn leaderboard(
    State(p): State<Platform>,
    headers: HeaderMap,
    axum::extract::Query(query): axum::extract::Query<Board>,
) -> Api<Json<Value>> {
    let me = p.session(&headers).await?;
    // Both lists use their matching index and never return account IDs or email.
    let rows: Vec<(String, i32, Option<bool>, bool)> = match query.route {
        Some(code) => {
            riot_sim::Route::parse(code).ok_or(Error(StatusCode::BAD_REQUEST, "无效路线"))?;
            sqlx::query_as(
                "SELECT u.nickname,b.millis,b.online,COALESCE(u.id=$1,false)
                FROM rro_best b JOIN rro_users u ON b.user_id=u.id WHERE route=$2
                ORDER BY b.millis,b.user_id LIMIT 50",
            )
            .bind(me)
            .bind(code as i32)
            .fetch_all(&p.db)
            .await?
        }
        None => {
            sqlx::query_as(
                "SELECT nickname,earned,NULL::boolean,COALESCE(id=$1,false)
            FROM rro_users WHERE earned>0 ORDER BY earned DESC,id LIMIT 50",
            )
            .bind(me)
            .fetch_all(&p.db)
            .await?
        }
    };
    let mut rank = 0;
    let mut previous = None;
    let entries: Vec<_> = rows
        .into_iter()
        .enumerate()
        .map(|(i, (nickname, value, online, mine))| {
            if previous != Some(value) {
                rank = i + 1;
                previous = Some(value);
            }
            json!({"rank":rank,"nickname":nickname,"value":value,"online":online,"mine":mine})
        })
        .collect();
    Ok(Json(json!({"entries":entries})))
}
