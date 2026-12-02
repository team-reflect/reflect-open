//! Provider-neutral OAuth 2.0 (RFC 6749) and OpenID Connect pieces for a
//! native app: PKCE (RFC 7636), the loopback redirect listener (RFC 8252),
//! token endpoint responses and errors, and ID token claim checks.

pub mod loopback;
mod oidc;
mod pkce;
mod token;

pub use oidc::{Claims, verify_id_token};
pub use pkce::{code_challenge, random_token};
pub use token::{TokenResponse, error_code};

/// The value of `key` in a raw query string.
pub fn query_value(query: &str, key: &str) -> Option<String> {
    form_urlencoded::parse(query.as_bytes())
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.into_owned())
}
