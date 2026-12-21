//! Token endpoint responses (RFC 6749 section 5).

use serde::Deserialize;

/// A token endpoint success body.
#[derive(Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    /// The OpenID Connect ID token.
    pub id_token: Option<String>,
    pub expires_in: Option<i64>,
    pub scope: Option<String>,
    /// The provider's own fields.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

impl TokenResponse {
    /// When the access token expires, in milliseconds; an hour when the
    /// response does not say.
    pub fn expires_at(&self, now_ms: i64) -> i64 {
        now_ms + self.expires_in.unwrap_or(3600) * 1000
    }

    /// The granted scopes; `None` when the response leaves them out, which
    /// means the requested ones (section 5.1).
    pub fn scopes(&self) -> Option<Vec<String>> {
        self.scope
            .as_ref()
            .map(|scope| scope.split_whitespace().map(str::to_owned).collect())
    }
}

/// The `error` code of a token endpoint error body (section 5.2).
pub fn error_code(body: &[u8]) -> Option<String> {
    #[derive(Deserialize)]
    struct ErrorBody {
        error: String,
    }
    serde_json::from_slice::<ErrorBody>(body)
        .ok()
        .map(|body| body.error)
}
