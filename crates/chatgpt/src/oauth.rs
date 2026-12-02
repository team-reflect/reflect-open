//! The OpenAI OAuth protocol: PKCE, the authorize URL, token responses, ID
//! token claims, and how token endpoint errors map to `AppError` kinds.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use reflect_types::{AppError, AppResult};
use reqwest::Url;
use serde::Deserialize;
use sha2::{Digest, Sha256};

/// The client id that registers a new client on a first sign-in.
pub const REGISTRATION_CLIENT_ID: &str = "dynamic_agent_client";
/// The scope that lets an access token use the ChatGPT plan.
pub const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
const SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
/// The loopback redirect path.
pub const CALLBACK_PATH: &str = "/auth/callback";
/// How long before expiry a token is refreshed.
const REFRESH_MARGIN_MS: i64 = 5 * 60_000;
/// Token endpoint errors after which only a new sign-in helps.
const TERMINAL_ERRORS: [&str; 6] = [
    "invalid_grant",
    "invalid_refresh_token",
    "token_expired",
    "refresh_token_expired",
    "refresh_token_invalidated",
    "refresh_token_reused",
];

/// The message of every error that only a new sign-in fixes.
pub const REAUTH_MESSAGE: &str = "Reconnect ChatGPT to keep using your plan.";
/// The message of a sign-in the user ended.
pub const CANCELLED_MESSAGE: &str = "Sign-in was cancelled.";

/// A random URL-safe string of 32 bytes of entropy.
pub fn random_token() -> String {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).expect("the OS random source is available");
    URL_SAFE_NO_PAD.encode(bytes)
}

/// A random `urn:uuid:` (version 4) that names this install to OpenAI.
pub fn random_host_id() -> String {
    let mut b = [0_u8; 16];
    getrandom::fill(&mut b).expect("the OS random source is available");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "urn:uuid:{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

/// The parameters of one authorize request.
pub struct AuthorizeRequest<'a> {
    pub authorize_endpoint: &'a str,
    pub resource: &'a str,
    pub redirect_uri: &'a str,
    pub host_id: &'a str,
    /// The issued client of a known account; `None` registers a new one.
    pub client_id: Option<&'a str>,
    pub login_hint: Option<&'a str>,
    pub force_consent: bool,
    pub state: &'a str,
    pub nonce: &'a str,
    pub code_verifier: &'a str,
}

/// The authorize page URL.
pub fn authorize_url(request: &AuthorizeRequest<'_>) -> AppResult<String> {
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(request.code_verifier.as_bytes()));
    let mut url = Url::parse(request.authorize_endpoint)
        .map_err(|err| AppError::parse(format!("bad authorize endpoint: {err}")))?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair(
            "client_id",
            request.client_id.unwrap_or(REGISTRATION_CLIENT_ID),
        );
        if request.client_id.is_none() {
            query.append_pair("agent_name_hint", "Reflect");
        }
        query
            .append_pair("ext_agent_host_id", request.host_id)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", request.redirect_uri)
            .append_pair("scope", SCOPES)
            .append_pair("resource", request.resource)
            .append_pair("state", request.state)
            .append_pair("nonce", request.nonce)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", &challenge);
        if let Some(hint) = request.login_hint {
            query.append_pair("login_hint", hint);
        }
        if request.force_consent {
            query.append_pair("prompt", "consent");
        }
    }
    Ok(url.into())
}

/// The value of `key` in a raw query string.
pub fn query_value(query: &str, key: &str) -> Option<String> {
    let url = Url::parse(&format!("http://localhost/?{query}")).ok()?;
    url.query_pairs()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.into_owned())
}

/// A form body for `pairs`.
pub fn form_body(pairs: &[(&str, &str)]) -> String {
    let mut url = Url::parse("http://localhost/").expect("a valid URL");
    url.query_pairs_mut().extend_pairs(pairs);
    url.query().unwrap_or_default().to_owned()
}

/// The client a callback belongs to: the issued id on a first sign-in, else
/// the requested one, which the callback must not contradict.
pub fn callback_client_id(query: &str, requested: Option<&str>) -> AppResult<String> {
    let issued = query_value(query, "client_id").filter(|id| !id.is_empty());
    match (requested, issued) {
        (None, Some(issued)) if issued != REGISTRATION_CLIENT_ID => Ok(issued),
        (None, _) => Err(AppError::parse(
            "ChatGPT did not finish registering Reflect.",
        )),
        (Some(requested), Some(issued)) if issued != requested => {
            Err(AppError::parse("ChatGPT answered for a different client."))
        }
        (Some(requested), _) => Ok(requested.to_owned()),
    }
}

/// A token endpoint success body.
#[derive(Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub id_token: Option<String>,
    pub expires_in: Option<i64>,
    pub scope: Option<String>,
    pub earliest_refresh_at: Option<serde_json::Value>,
}

impl TokenResponse {
    pub fn expires_at(&self, now_ms: i64) -> i64 {
        now_ms + self.expires_in.unwrap_or(3600) * 1000
    }

    /// `earliest_refresh_at` in milliseconds: epoch seconds or an RFC 3339 string.
    pub fn earliest_refresh_at(&self) -> Option<i64> {
        match self.earliest_refresh_at.as_ref()? {
            serde_json::Value::Number(seconds) => Some((seconds.as_f64()? * 1000.0) as i64),
            serde_json::Value::String(text) => text
                .parse::<jiff::Timestamp>()
                .ok()
                .map(|at| at.as_millisecond()),
            _ => None,
        }
    }

    pub fn scopes(&self) -> Option<Vec<String>> {
        self.scope
            .as_ref()
            .map(|scope| scope.split_whitespace().map(str::to_owned).collect())
    }
}

/// The error of a token endpoint failure with `status` and `body`.
pub fn token_error(status: u16, body: &[u8]) -> AppError {
    #[derive(Deserialize)]
    struct ErrorBody {
        error: Option<String>,
    }
    let code = serde_json::from_slice::<ErrorBody>(body)
        .ok()
        .and_then(|body| body.error)
        .unwrap_or_default();
    if TERMINAL_ERRORS.contains(&code.as_str()) {
        AppError::Auth {
            message: REAUTH_MESSAGE.into(),
        }
    } else if status >= 500 || status == 429 {
        AppError::Network {
            message: format!("ChatGPT sign-in is unavailable ({status})."),
        }
    } else {
        AppError::parse(format!("ChatGPT rejected the request ({status} {code})."))
    }
}

/// The verified account claims of an ID token.
pub struct Claims {
    pub subject: String,
    pub email: String,
    pub name: String,
}

/// Checks the ID token claims (issuer, audience, nonce, expiry). The token
/// came straight from the token endpoint over TLS, so its signature is not
/// checked (OpenID Connect Core 3.1.3.7).
pub fn verify_id_token(
    id_token: &str,
    issuer: &str,
    client_id: &str,
    nonce: &str,
    now_ms: i64,
) -> AppResult<Claims> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Audience {
        One(String),
        Many(Vec<String>),
    }
    #[derive(Deserialize)]
    struct Payload {
        iss: String,
        aud: Audience,
        sub: String,
        exp: i64,
        nonce: Option<String>,
        email: Option<String>,
        name: Option<String>,
    }
    let invalid =
        |what: &str| AppError::parse(format!("ChatGPT sent an invalid ID token ({what})."));
    let payload = id_token
        .split('.')
        .nth(1)
        .ok_or_else(|| invalid("format"))?;
    let payload = URL_SAFE_NO_PAD
        .decode(payload.trim_end_matches('='))
        .map_err(|_| invalid("encoding"))?;
    let payload: Payload = serde_json::from_slice(&payload).map_err(|_| invalid("claims"))?;
    let audience_ok = match &payload.aud {
        Audience::One(aud) => aud == client_id,
        Audience::Many(auds) => auds.iter().any(|aud| aud == client_id),
    };
    if payload.iss != issuer {
        return Err(invalid("issuer"));
    }
    if !audience_ok {
        return Err(invalid("audience"));
    }
    if payload.nonce.as_deref() != Some(nonce) {
        return Err(invalid("nonce"));
    }
    if payload.exp * 1000 <= now_ms {
        return Err(invalid("expired"));
    }
    Ok(Claims {
        subject: payload.sub,
        email: payload.email.unwrap_or_default(),
        name: payload.name.unwrap_or_default(),
    })
}

/// Whether a token expiring at `expires_at` should be refreshed at `now`.
pub fn needs_refresh(expires_at: i64, earliest_refresh_at: Option<i64>, now: i64) -> bool {
    now >= expires_at - REFRESH_MARGIN_MS && now >= earliest_refresh_at.unwrap_or(i64::MIN)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(client_id: Option<&str>) -> AuthorizeRequest<'_> {
        AuthorizeRequest {
            authorize_endpoint: "https://auth.openai.com/api/accounts/authorize",
            resource: "https://api.openai.com/v1",
            redirect_uri: "http://127.0.0.1:4321/auth/callback",
            host_id: "urn:uuid:host",
            client_id,
            login_hint: client_id.map(|_| "alex@example.com"),
            force_consent: client_id.is_some(),
            state: "state-1",
            nonce: "nonce-1",
            code_verifier: "verifier",
        }
    }

    #[test]
    fn authorize_url_registers_a_client_on_a_first_sign_in() {
        let url = authorize_url(&request(None)).unwrap();
        assert!(url.starts_with("https://auth.openai.com/api/accounts/authorize?"));
        let query = url.split_once('?').unwrap().1;
        assert_eq!(
            query_value(query, "client_id").unwrap(),
            REGISTRATION_CLIENT_ID
        );
        assert_eq!(query_value(query, "agent_name_hint").unwrap(), "Reflect");
        assert_eq!(query_value(query, "scope").unwrap(), SCOPES);
        assert_eq!(
            query_value(query, "code_challenge").unwrap(),
            URL_SAFE_NO_PAD.encode(Sha256::digest(b"verifier"))
        );
        assert_eq!(query_value(query, "login_hint"), None);
        assert_eq!(query_value(query, "prompt"), None);
    }

    #[test]
    fn authorize_url_reuses_the_issued_client() {
        let url = authorize_url(&request(Some("oaiapp_1"))).unwrap();
        let query = url.split_once('?').unwrap().1;
        assert_eq!(query_value(query, "client_id").unwrap(), "oaiapp_1");
        assert_eq!(query_value(query, "agent_name_hint"), None);
        assert_eq!(
            query_value(query, "login_hint").unwrap(),
            "alex@example.com"
        );
        assert_eq!(query_value(query, "prompt").unwrap(), "consent");
    }

    #[test]
    fn callback_client_id_rules() {
        assert_eq!(
            callback_client_id("client_id=oaiapp_1", None).unwrap(),
            "oaiapp_1"
        );
        assert!(callback_client_id("code=x", None).is_err());
        assert!(callback_client_id("client_id=dynamic_agent_client", None).is_err());
        assert_eq!(
            callback_client_id("code=x", Some("oaiapp_1")).unwrap(),
            "oaiapp_1"
        );
        assert!(callback_client_id("client_id=oaiapp_2", Some("oaiapp_1")).is_err());
    }

    #[test]
    fn token_errors_map_to_kinds() {
        let auth = token_error(400, br#"{"error":"refresh_token_reused"}"#);
        assert!(matches!(auth, AppError::Auth { .. }));
        let network = token_error(503, br#"{"error":"server_error"}"#);
        assert!(matches!(network, AppError::Network { .. }));
        let config = token_error(401, br#"{"error":"invalid_client"}"#);
        assert!(matches!(config, AppError::Parse { .. }));
    }

    #[test]
    fn refresh_waits_for_the_margin_and_earliest_refresh_at() {
        let expires_at = 10 * 60_000;
        assert!(!needs_refresh(expires_at, None, 0));
        assert!(needs_refresh(expires_at, None, 5 * 60_000));
        assert!(!needs_refresh(expires_at, Some(6 * 60_000), 5 * 60_000));
    }

    #[test]
    fn id_token_claims_are_checked() {
        let token = |claims: &str| format!("e30.{}.", URL_SAFE_NO_PAD.encode(claims));
        let good = token(
            r#"{"iss":"https://i","aud":["c"],"sub":"user-1","exp":100,"nonce":"n","email":"a@b.c"}"#,
        );
        let claims = verify_id_token(&good, "https://i", "c", "n", 0).unwrap();
        assert_eq!(
            (claims.subject.as_str(), claims.email.as_str()),
            ("user-1", "a@b.c")
        );
        assert!(verify_id_token(&good, "https://i", "c", "other", 0).is_err());
        assert!(verify_id_token(&good, "https://i", "d", "n", 0).is_err());
        assert!(verify_id_token(&good, "https://i", "c", "n", 100_000).is_err());
    }
}
