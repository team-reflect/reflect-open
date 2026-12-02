//! ID token claim checks (OpenID Connect Core 3.1.3.7).

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use reflect_types::{AppError, AppResult};
use serde::Deserialize;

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
        .decode(payload)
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

#[cfg(test)]
mod tests {
    use super::*;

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
