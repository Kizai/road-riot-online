//! Registration, session writes and WebSocket upgrades share one browser policy.
use axum::http::{header, HeaderMap, HeaderValue};
use url::Url;

#[derive(Clone)]
pub(super) enum Origins {
    Auto,
    Fixed(Vec<HeaderValue>),
}

fn parse(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}

impl Origins {
    pub(super) fn new(setting: &str) -> anyhow::Result<Self> {
        if matches!(setting.trim(), "" | "auto") {
            return Ok(Self::Auto);
        }
        let mut url = parse(setting.trim()).ok_or_else(|| {
            anyhow::anyhow!("APP_ORIGIN 应为 auto 或完整网页来源，例如 https://game.example.com")
        })?;
        let mut values = vec![url.origin().ascii_serialization().parse()?];
        let other = match url.host_str() {
            Some("localhost") => Some("127.0.0.1"),
            Some("127.0.0.1") => Some("localhost"),
            _ => None,
        };
        if let Some(host) = other {
            url.set_host(Some(host))?;
            values.push(url.origin().ascii_serialization().parse()?);
        }
        Ok(Self::Fixed(values))
    }

    pub(super) fn accepts(&self, headers: &HeaderMap) -> bool {
        let mut origins = headers.get_all(header::ORIGIN).iter();
        let Some(raw) = origins.next() else {
            return false;
        };
        if origins.next().is_some() {
            return false;
        }
        if let Self::Fixed(values) = self {
            return values.contains(raw);
        }
        let Ok(value) = raw.to_str() else {
            return false;
        };
        let Some(url) = parse(value) else {
            return false;
        };
        if value != url.origin().ascii_serialization() {
            return false;
        }

        // The browser knows the public origin even if a proxy rewrites Host.
        // Scripts cannot set Fetch Metadata headers. Never allow sibling sites.
        if let Some(site) = headers.get("sec-fetch-site") {
            return site == "same-origin";
        }
        // LAN HTTP and older browsers can omit Fetch Metadata. Compare the
        // complete authority, including non-default ports, without trusting XFH.
        let Some(host) = headers.get(header::HOST).and_then(|h| h.to_str().ok()) else {
            return false;
        };
        let authority = &url[url::Position::BeforeHost..url::Position::AfterPort];
        host.eq_ignore_ascii_case(authority)
            || (url.port().is_none()
                && host.eq_ignore_ascii_case(&format!(
                    "{authority}:{}",
                    url.port_or_known_default().unwrap()
                )))
    }

    pub(super) fn secure(&self, headers: &HeaderMap) -> bool {
        match self {
            Self::Fixed(values) => values[0].as_bytes().starts_with(b"https://"),
            Self::Auto => headers
                .get(header::ORIGIN)
                .is_some_and(|h| h.as_bytes().starts_with(b"https://")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(origin: &str, host: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, origin.parse().unwrap());
        headers.insert(header::HOST, host.parse().unwrap());
        headers
    }

    #[test]
    fn auto_accepts_public_domains_and_lan() {
        let policy = Origins::new("auto").unwrap();
        for (origin, host) in [
            ("http://192.168.1.5:13140", "192.168.1.5:13140"),
            ("https://play.example.com", "PLAY.example.com:443"),
            ("https://race.example.org:8443", "race.example.org:8443"),
            ("http://[::1]:13140", "[::1]:13140"),
            ("http://nas", "nas:80"),
        ] {
            let h = request(origin, host);
            assert!(policy.accepts(&h));
            assert_eq!(policy.secure(&h), origin.starts_with("https:"));
        }
        let mut h = request("https://play.example.org", "nas:13140");
        h.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
        assert!(policy.accepts(&h));
        assert!(policy.secure(&h));
    }

    #[test]
    fn auto_rejects_cross_site_or_invalid_sources() {
        let policy = Origins::new("").unwrap();
        assert!(!policy.accepts(&HeaderMap::new()));
        for origin in [
            "null",
            "file://nas",
            "https://other.org",
            "https://nas:13140",
            "https://nas.evil.test",
            "https://nas/path",
            "http://user@nas",
            "https://nas?x",
        ] {
            let mut h = request(origin, "nas");
            h.insert("x-forwarded-host", HeaderValue::from_static("other.org"));
            assert!(!policy.accepts(&h), "{origin}");
        }
        let mut h = request("https://nas", "nas");
        for site in ["cross-site", "same-site", "none"] {
            h.insert("sec-fetch-site", site.parse().unwrap());
            assert!(!policy.accepts(&h));
        }
        h.append(header::ORIGIN, HeaderValue::from_static("https://nas"));
        h.remove("sec-fetch-site");
        assert!(!policy.accepts(&h));
    }

    #[test]
    fn fixed_mode_is_still_explicit() {
        assert!(Origins::new("*").is_err());
        let policy = Origins::new("http://localhost:5190").unwrap();
        assert!(policy.accepts(&request("http://127.0.0.1:5190", "localhost:3140")));
        let mut h = request("http://nas", "nas");
        h.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
        assert!(!policy.accepts(&h));
    }
}
