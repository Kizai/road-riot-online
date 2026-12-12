//! GIS browser flow. Verify locally against Google's cached public keys.
//! https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
use super::*;
use jsonwebtoken::{decode, decode_header, jwk::JwkSet, Algorithm, DecodingKey, Validation};
use serde::Deserialize;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;
use uuid::Uuid;

pub(super) const INVALID: Error = Error(
    StatusCode::UNAUTHORIZED,
    "Google 登录凭据无效或已过期，请刷新后重试",
);
const UNREACHABLE: Error = Error(
    StatusCode::SERVICE_UNAVAILABLE,
    "Google 登录暂时不可用，请稍后重试",
);
const GOOGLE_KEYS: &str = "https://www.googleapis.com/oauth2/v3/certs";

pub(super) struct Google {
    pub client_id: String,
    http: reqwest::Client,
    keys: Mutex<Option<Keys>>,
}

struct Keys {
    set: JwkSet,
    loaded: Instant,
    ttl: Duration,
}

#[derive(Deserialize)]
pub(super) struct Credential {
    credential: String,
}

#[derive(Clone, Deserialize)]
struct Claims {
    sub: String,
    email: String,
    email_verified: bool,
    name: Option<String>,
    nonce: String,
    iat: u64,
    azp: Option<String>,
}

fn cache_ttl(headers: &HeaderMap) -> Duration {
    let max_age = headers
        .get(header::CACHE_CONTROL)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| {
            s.split(',')
                .find_map(|d| d.trim().strip_prefix("max-age=")?.parse::<u64>().ok())
        })
        .unwrap_or(300);
    let age = headers
        .get(header::AGE)
        .and_then(|h| h.to_str().ok()?.parse().ok())
        .unwrap_or(0);
    Duration::from_secs(max_age.saturating_sub(age).min(86400))
}

impl Google {
    pub(super) fn new(client_id: String) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            client_id,
            http,
            keys: Mutex::new(None),
        })
    }

    async fn key(&self, kid: &str) -> Api<DecodingKey> {
        let mut cache = self.keys.lock().await;
        let fresh = cache.as_ref().is_some_and(|cache| {
            cache.loaded.elapsed() < cache.ttl
                && (cache.set.find(kid).is_some()
                    || cache.loaded.elapsed() < Duration::from_secs(60))
        });
        if !fresh {
            // Single-flight refresh. The untrusted token never controls the address.
            let response = self
                .http
                .get(GOOGLE_KEYS)
                .send()
                .await
                .and_then(reqwest::Response::error_for_status)
                .map_err(|_| UNREACHABLE)?;
            let ttl = cache_ttl(response.headers());
            let set = response.json().await.map_err(|_| UNREACHABLE)?;
            *cache = Some(Keys {
                set,
                loaded: Instant::now(),
                ttl,
            });
        }
        let jwk = cache
            .as_ref()
            .and_then(|c| c.set.find(kid))
            .ok_or(INVALID)?;
        DecodingKey::from_jwk(jwk).map_err(|_| INVALID)
    }

    async fn verify(&self, token: &str) -> Api<Claims> {
        let header = decode_header(token).map_err(|_| INVALID)?;
        if header.alg != Algorithm::RS256 {
            return Err(INVALID);
        }
        let key = self.key(&header.kid.ok_or(INVALID)?).await?;
        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_issuer(&["accounts.google.com", "https://accounts.google.com"]);
        validation.set_audience(&[&self.client_id]);
        validation.set_required_spec_claims(&["iss", "aud", "exp", "sub"]);
        validation.leeway = 0;
        let claims = decode::<Claims>(token, &key, &validation)
            .map_err(|_| INVALID)?
            .claims;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| UNAVAILABLE)?
            .as_secs();
        if !claims.email_verified
            || claims.sub.is_empty()
            || claims.sub.len() > 255
            || claims.nonce.len() != 43
            || claims.iat > now + 60
            || claims
                .azp
                .as_ref()
                .is_some_and(|azp| azp != &self.client_id)
        {
            return Err(INVALID);
        }
        Ok(claims)
    }
}

pub(super) async fn login(
    State(platform): State<Platform>,
    headers: HeaderMap,
    Json(req): Json<Credential>,
) -> Api<Response> {
    let google = platform.google.as_ref().ok_or(Error(
        StatusCode::SERVICE_UNAVAILABLE,
        "未配置 Google 登录，请使用邮箱",
    ))?;
    let claims = google.verify(&req.credential).await?;
    platform.consume_challenge(&headers, &claims.nonce).await?;
    let email = accounts::email(&claims.email)?;
    let name: String = claims
        .name
        .unwrap_or_default()
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(24)
        .collect();
    let nickname = if name.is_empty() {
        "公路车手"
    } else {
        &name
    };

    // One row per identity. Conflicting e-mail never grants access to a local account.
    // The second SELECT sees a concurrent first login after the unique constraint waits.
    let mut tx = platform.db.begin().await?;
    sqlx::query(
        "INSERT INTO rro_users(id,email,nickname,google_sub)
         VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(email)
    .bind(nickname)
    .bind(&claims.sub)
    .execute(&mut *tx)
    .await?;
    let user = sqlx::query_as::<_, (String, String, String)>(
        "SELECT id,email,nickname FROM rro_users WHERE google_sub=$1",
    )
    .bind(&claims.sub)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(accounts::CONFLICT)?;
    tx.commit().await?;
    platform.sign_in(&headers, user.into()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn honours_remaining_key_lifetime() {
        let mut h = HeaderMap::new();
        h.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=7200, must-revalidate"),
        );
        h.insert(header::AGE, HeaderValue::from_static("100"));
        assert_eq!(cache_ttl(&h).as_secs(), 7100);
    }

    #[tokio::test]
    async fn refuses_invalid_or_unsigned_tokens_without_fetching_keys() {
        let google = Google::new("test-client".into()).unwrap();
        for token in [
            "not-a-token",
            "eyJhbGciOiJub25lIn0.e30.",
            "eyJhbGciOiJIUzI1NiJ9.e30.eA",
        ] {
            assert!(matches!(
                google.verify(token).await,
                Err(Error(StatusCode::UNAUTHORIZED, _))
            ));
        }
    }
}
