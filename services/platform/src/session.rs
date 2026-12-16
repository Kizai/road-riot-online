use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{rngs::OsRng, RngCore};
use redis::AsyncCommands;
use sha2::{Digest, Sha256};

const SESSION_SECONDS: u64 = 7 * 24 * 3600;

fn random() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}
fn digest(text: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(text.as_bytes()))
}
fn read_cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|part| part.trim().split_once('='))
        .find(|(key, value)| {
            *key == name
                && value.len() == 43
                && value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
        .map(|(_, value)| value)
}

fn session_key(secret: &str) -> String {
    format!("rro:session:{}", digest(secret))
}

const HTTPS_COOKIE: &str = "__Host-session";
const HTTP_COOKIE: &str = "rro_session";

impl Platform {
    fn cookie(&self, headers: &HeaderMap, secret: &str, ttl: u64) -> HeaderValue {
        let (name, secure) = if self.origins.secure(headers) {
            (HTTPS_COOKIE, "; Secure")
        } else {
            (HTTP_COOKIE, "")
        };
        format!("{name}={secret}; Max-Age={ttl}; Path=/; HttpOnly; SameSite=Lax{secure}")
            .parse()
            .expect("cookie values are server-generated base64url")
    }

    fn session_cookie(&self, headers: &HeaderMap) -> Option<String> {
        // Same-origin GETs need not send Origin. Browsers only send the
        // __Host- cookie over HTTPS. Prefer it when both cookies exist.
        let token = if matches!(self.origins, origin::Origins::Auto)
            && !headers.contains_key(header::ORIGIN)
        {
            read_cookie(headers, HTTPS_COOKIE).or_else(|| read_cookie(headers, HTTP_COOKIE))
        } else if self.origins.secure(headers) {
            read_cookie(headers, HTTPS_COOKIE)
        } else {
            read_cookie(headers, HTTP_COOKIE)
        };
        token.map(session_key)
    }

    pub(super) async fn session(&self, headers: &HeaderMap) -> Api<Option<String>> {
        let Some(key) = self.session_cookie(headers) else {
            return Ok(None);
        };
        Ok(self.redis.clone().get(key).await?)
    }

    pub(super) async fn sign_in(&self, headers: &HeaderMap, user: User) -> Api<Response> {
        let secret = random();
        let mut pipeline = redis::pipe();
        pipeline.atomic();
        if let Some(old) = self.session_cookie(headers) {
            pipeline.del(old).ignore();
        }
        pipeline
            .set_ex(session_key(&secret), &user.id, SESSION_SECONDS)
            .ignore();
        pipeline.query_async::<()>(&mut self.redis.clone()).await?;
        Ok((
            [(
                header::SET_COOKIE,
                self.cookie(headers, &secret, SESSION_SECONDS),
            )],
            Json(json!({"user":user})),
        )
            .into_response())
    }

    pub(super) async fn limit(&self, scope: &str, subject: &str, max: i64) -> Api<()> {
        // Atomic fixed window with no raw e-mail or IP address in a Redis key.
        let hits: i64 = redis::cmd("EVAL")
            .arg("local n=redis.call('INCR', KEYS[1]); if n==1 then redis.call('EXPIRE', KEYS[1], 60) end; return n")
            .arg(1).arg(format!("rro:limit:{scope}:{}", digest(subject)))
            .query_async(&mut self.redis.clone()).await?;
        if hits > max {
            return Err(THROTTLED);
        }
        Ok(())
    }
}

pub(super) async fn me(State(platform): State<Platform>, headers: HeaderMap) -> Api<Response> {
    let user = match platform.session(&headers).await? {
        Some(id) => sqlx::query_as::<_, (String, String, String)>(
            "SELECT id, email, nickname FROM rro_users WHERE id=$1",
        )
        .bind(id)
        .fetch_optional(&platform.db)
        .await?
        .map(User::from),
        None => None,
    };
    Ok(Json(json!({"user":user})).into_response())
}

pub(super) async fn logout(State(platform): State<Platform>, headers: HeaderMap) -> Api<Response> {
    if let Some(key) = platform.session_cookie(&headers) {
        platform.redis.clone().del::<_, ()>(key).await?;
    }
    Ok((
        [(header::SET_COOKIE, platform.cookie(&headers, "", 0))],
        Json(json!({"ok":true})),
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_hashes_are_isolated() {
        let (a, b) = (random(), random());
        let mut headers = HeaderMap::new();
        headers.append(
            header::COOKIE,
            format!("session=other; rro_session_note={a}")
                .parse()
                .unwrap(),
        );
        headers.append(
            header::COOKIE,
            format!("other=1; rro_session={b}").parse().unwrap(),
        );
        assert_eq!(read_cookie(&headers, "rro_session"), Some(b.as_str()));
        assert_eq!(read_cookie(&headers, "__Host-session"), None);
        assert_ne!(session_key(&a), session_key(&b));
        assert!(!session_key(&a).contains(&a));
    }
}
