use super::*;
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand::rngs::OsRng;
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
pub(super) struct Credentials {
    email: String,
    password: String,
    nickname: Option<String>,
}

const CONFLICT: Error = Error(StatusCode::CONFLICT, "该邮箱已注册，请直接登录");
const DENIED: Error = Error(StatusCode::UNAUTHORIZED, "邮箱或密码不正确");

fn email(raw: &str) -> Api<String> {
    let value = raw.trim().to_ascii_lowercase();
    let invalid = Error(StatusCode::BAD_REQUEST, "请输入有效的邮箱地址");
    let Some((local, host)) = value.split_once('@') else {
        return Err(invalid);
    };
    if value.len() > 254
        || local.is_empty()
        || local.len() > 64
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
        || !local
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".!#$%&'*+-/=?^_{}|~".contains(&c))
        || !host.contains('.')
        || !host.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
    {
        return Err(invalid);
    }
    Ok(value)
}

fn validate_password(value: &str) -> Api<()> {
    if !(8..=128).contains(&value.chars().count()) {
        return Err(Error(
            StatusCode::BAD_REQUEST,
            "密码长度应为 8 至 128 个字符",
        ));
    }
    Ok(())
}

fn hash(password: &str) -> Api<String> {
    let salt = SaltString::generate(&mut OsRng);
    Ok(Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|_| UNAVAILABLE)?
        .to_string())
}

fn verify(password: &str, saved: Option<&str>) -> Api<()> {
    // Spend the same Argon2 work for unknown addresses and legacy passwordless accounts.
    let Some(saved) = saved else {
        hash(password)?;
        return Err(DENIED);
    };
    let phc = PasswordHash::new(saved).map_err(|_| UNAVAILABLE)?;
    Argon2::default()
        .verify_password(password.as_bytes(), &phc)
        .map_err(|_| DENIED)
}

impl Platform {
    async fn blocking_hash<T: Send + 'static>(
        &self,
        task: impl FnOnce() -> Api<T> + Send + 'static,
    ) -> Api<T> {
        let permit = self
            .hashing
            .clone()
            .try_acquire_owned()
            .map_err(|_| THROTTLED)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            task()
        })
        .await
        .map_err(|_| UNAVAILABLE)?
    }
}

pub(super) async fn register(
    State(platform): State<Platform>,
    headers: HeaderMap,
    Json(req): Json<Credentials>,
) -> Api<Response> {
    let email = email(&req.email)?;
    validate_password(&req.password)?;
    let nickname = req.nickname.as_deref().unwrap_or_default().trim();
    let id = Uuid::new_v4().to_string();
    let nickname = if nickname.is_empty() {
        format!("车手{}", &id[..8])
    } else {
        nickname.to_owned()
    };
    if nickname.chars().count() > 24 || nickname.chars().any(char::is_control) {
        return Err(Error(
            StatusCode::BAD_REQUEST,
            "昵称长度应为 1 至 24 个字符",
        ));
    }
    platform.limit("register", &email, 5).await?;
    let phc = platform.blocking_hash(move || hash(&req.password)).await?;
    let user = sqlx::query_as::<_, (String, String, String)>(
        "INSERT INTO rro_users(id, email, nickname, password_hash)
         VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id,email,nickname",
    )
    .bind(id)
    .bind(email)
    .bind(nickname)
    .bind(phc)
    .fetch_optional(&platform.db)
    .await?
    .ok_or(CONFLICT)?;
    platform.sign_in(&headers, user.into()).await
}

pub(super) async fn login(
    State(platform): State<Platform>,
    headers: HeaderMap,
    Json(req): Json<Credentials>,
) -> Api<Response> {
    let email = email(&req.email)?;
    validate_password(&req.password)?;
    platform.limit("login", &email, 12).await?;
    let row = sqlx::query_as::<_, (String, String, Option<String>)>(
        "SELECT id, nickname, password_hash FROM rro_users WHERE email=$1",
    )
    .bind(&email)
    .fetch_optional(&platform.db)
    .await?;
    let (id, nickname, saved) = row.unwrap_or_default();
    platform
        .blocking_hash(move || verify(&req.password, saved.as_deref()))
        .await?;
    platform
        .sign_in(
            &headers,
            User {
                id,
                email,
                nickname,
            },
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_normalizes() {
        assert_eq!(
            email("  Rider+1@EXAMPLE.Test ").unwrap(),
            "rider+1@example.test"
        );
        for invalid in [
            "",
            "@x.test",
            "no-domain@local",
            "two@@example.test",
            "a@.test",
            "a@x-.test",
            "a@x.test\nother",
        ] {
            assert!(email(invalid).is_err());
        }
        assert!(validate_password("short").is_err());
        assert!(validate_password(&"x".repeat(129)).is_err());
        assert!(validate_password(&"好".repeat(8)).is_ok());
    }

    #[test]
    fn salted_argon2id() {
        let a = hash("a test password").unwrap();
        assert!(a.starts_with("$argon2id$"));
        assert_ne!(hash("a test password").unwrap(), a);
        assert!(verify("a test password", Some(&a)).is_ok());
        assert_eq!(verify("bad password", Some(&a)).unwrap_err().0, DENIED.0);
        assert_eq!(verify("bad password", None).unwrap_err().0, DENIED.0);
    }
}
