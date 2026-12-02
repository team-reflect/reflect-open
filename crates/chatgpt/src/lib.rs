//! Sign in with ChatGPT. The app's one Rust process owns every ChatGPT token:
//! a per-entry async mutex makes each refresh run once for every window.

mod oauth;

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use reflect_oauth::loopback::{Error as LoopbackError, Listener};
use reflect_oauth::{TokenResponse, query_value, random_token};
use reflect_types::{
    AppError, AppResult, ChatGptAccount, ChatGptModel, ChatGptSignInStarted, ChatGptToken,
};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

use oauth::{CANCELLED_MESSAGE, REAUTH_MESSAGE};

/// How long a sign-in waits for its callback.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// How long one token or model request may take.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const HOST_ID_NAME: &str = "chatgpt-host-id";

/// The keychain, as a name to value store.
pub trait SecretStore: Send + Sync + 'static {
    fn load(&self, name: &str) -> impl Future<Output = AppResult<Option<String>>> + Send;
    fn save(&self, name: &str, value: &str) -> impl Future<Output = AppResult<()>> + Send;
    fn delete(&self, name: &str) -> impl Future<Output = AppResult<()>> + Send;
}

/// Where the OAuth and API requests go; tests point them at a local server.
pub struct Endpoints {
    /// The issuer; the OAuth endpoints live under it.
    pub issuer: String,
    /// The API base, also the OAuth `resource`.
    pub api: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            issuer: "https://auth.openai.com".into(),
            api: "https://api.openai.com/v1".into(),
        }
    }
}

/// The keychain record of one ChatGPT entry. Signing out keeps the client
/// and account and clears the tokens.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    client_id: String,
    subject: String,
    email: String,
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_at: i64,
    earliest_refresh_at: Option<i64>,
    scopes: Vec<String>,
}

impl Record {
    fn plan_enabled(&self) -> bool {
        self.scopes.iter().any(|scope| scope == oauth::PLAN_SCOPE)
    }

    fn signed_out(&self) -> Self {
        Self {
            access_token: None,
            refresh_token: None,
            ..self.clone()
        }
    }
}

struct Attempt {
    config_id: String,
    listener: Listener,
    pasted: tokio::sync::Mutex<mpsc::UnboundedReceiver<String>>,
    paste: mpsc::UnboundedSender<String>,
    state: String,
    nonce: String,
    code_verifier: String,
    redirect_uri: String,
    known: Option<Record>,
}

/// Serializes the keychain reads and writes of one entry.
type EntryLock = Arc<tokio::sync::Mutex<()>>;

/// The ChatGPT sign-ins and tokens of the app.
pub struct ChatGpt<S> {
    store: S,
    endpoints: Endpoints,
    http: reqwest::Client,
    attempts: Mutex<HashMap<String, Arc<Attempt>>>,
    locks: Mutex<HashMap<String, EntryLock>>,
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

fn reauth() -> AppError {
    AppError::Auth {
        message: REAUTH_MESSAGE.into(),
    }
}

fn record_name(config_id: &str) -> String {
    format!("chatgpt-auth:{config_id}")
}

impl<S: SecretStore> ChatGpt<S> {
    pub fn new(store: S, endpoints: Endpoints) -> Self {
        let http = reflect_utils::http::client_builder()
            .timeout(REQUEST_TIMEOUT)
            .build()
            .expect("the HTTP client builds");
        Self {
            store,
            endpoints,
            http,
            attempts: Mutex::default(),
            locks: Mutex::default(),
        }
    }

    /// Opens a loopback listener and returns the authorize page for
    /// `config_id`. A known entry reuses its client and account.
    pub async fn start_sign_in(
        &self,
        config_id: String,
        force_consent: bool,
        redirect: Option<String>,
    ) -> AppResult<ChatGptSignInStarted> {
        let known = self.read(&config_id).await?;
        let host_id = match self.store.load(HOST_ID_NAME).await? {
            Some(host_id) => host_id,
            None => {
                let host_id = oauth::random_host_id();
                self.store.save(HOST_ID_NAME, &host_id).await?;
                host_id
            }
        };
        let listener = Listener::bind(oauth::CALLBACK_PATH.into(), redirect).await?;
        let redirect_uri = format!(
            "http://127.0.0.1:{}{}",
            listener.port(),
            oauth::CALLBACK_PATH
        );
        let (paste, pasted) = mpsc::unbounded_channel();
        let attempt = Attempt {
            config_id,
            listener,
            pasted: tokio::sync::Mutex::new(pasted),
            paste,
            state: random_token(),
            nonce: random_token(),
            code_verifier: random_token(),
            redirect_uri,
            known,
        };
        let url = oauth::authorize_url(&oauth::AuthorizeRequest {
            authorize_endpoint: &format!("{}/api/accounts/authorize", self.endpoints.issuer),
            resource: &self.endpoints.api,
            redirect_uri: &attempt.redirect_uri,
            host_id: &host_id,
            client_id: attempt.known.as_ref().map(|known| known.client_id.as_str()),
            login_hint: attempt
                .known
                .as_ref()
                .map(|known| known.email.as_str())
                .filter(|email| !email.is_empty()),
            force_consent,
            state: &attempt.state,
            nonce: &attempt.nonce,
            code_verifier: &attempt.code_verifier,
        })?;
        let attempt_id = attempt.state.clone();
        self.attempts()
            .insert(attempt_id.clone(), Arc::new(attempt));
        Ok(ChatGptSignInStarted { attempt_id, url })
    }

    /// Waits for the attempt's callback, exchanges the code, and stores the
    /// tokens. The attempt ends either way.
    pub async fn finish_sign_in(&self, attempt_id: String) -> AppResult<ChatGptAccount> {
        let attempt = self.attempt(&attempt_id)?;
        let result = self.complete(&attempt).await;
        self.cancel_sign_in(attempt_id);
        result
    }

    /// Hands the attempt a callback URL the user pasted from the browser.
    pub fn submit_sign_in(&self, attempt_id: String, url: String) -> AppResult<()> {
        let attempt = self.attempt(&attempt_id)?;
        let query = url
            .split_once('?')
            .map(|(_, query)| query)
            .unwrap_or_default();
        if query_value(query, "state").as_deref() != Some(attempt.state.as_str()) {
            return Err(AppError::parse("That URL is from a different sign-in."));
        }
        let _ = attempt.paste.send(query.to_owned());
        Ok(())
    }

    /// Ends the attempt (a no-op for an unknown id).
    pub fn cancel_sign_in(&self, attempt_id: String) {
        if let Some(attempt) = self.attempts().remove(&attempt_id) {
            attempt.listener.close();
        }
    }

    /// A valid access token of the entry, refreshed when needed. A token the
    /// API rejected (`rejected`) is refreshed even when it looks valid,
    /// unless another caller already replaced it.
    pub async fn access_token(
        &self,
        config_id: String,
        rejected: Option<String>,
    ) -> AppResult<ChatGptToken> {
        let lock = self.lock(&config_id);
        let _guard = lock.lock().await;
        let record = self.read(&config_id).await?.ok_or_else(reauth)?;
        self.valid_token(&config_id, record, rejected).await
    }

    /// The models the account lists, in server order.
    pub async fn models(&self, config_id: String) -> AppResult<Vec<ChatGptModel>> {
        #[derive(Deserialize)]
        struct Listed {
            slug: String,
            display_name: Option<String>,
            visibility: Option<String>,
        }
        #[derive(Deserialize)]
        struct Body {
            #[serde(default)]
            models: Vec<Listed>,
        }
        let token = self.access_token(config_id, None).await?;
        let body: Body = self
            .http
            .get(format!("{}/models", self.endpoints.api))
            .bearer_auth(token.access_token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(body
            .models
            .into_iter()
            .filter(|model| model.visibility.as_deref() == Some("list"))
            .map(|model| ChatGptModel {
                label: model.display_name.unwrap_or_else(|| model.slug.clone()),
                id: model.slug,
            })
            .collect())
    }

    /// Revokes the tokens and clears them, keeping the client and account.
    /// Returns whether the server confirmed the revocation.
    pub async fn disconnect(&self, config_id: String) -> AppResult<bool> {
        let lock = self.lock(&config_id);
        let _guard = lock.lock().await;
        let Some(record) = self.read(&config_id).await? else {
            return Ok(true);
        };
        let revoked = self.revoke(&record).await;
        self.write(&config_id, &record.signed_out()).await?;
        Ok(revoked)
    }

    /// Revokes the tokens and deletes the entry's record.
    pub async fn remove(&self, config_id: String) -> AppResult<()> {
        let lock = self.lock(&config_id);
        let _guard = lock.lock().await;
        if let Some(record) = self.read(&config_id).await? {
            self.revoke(&record).await;
        }
        self.store.delete(&record_name(&config_id)).await
    }

    async fn complete(&self, attempt: &Attempt) -> AppResult<ChatGptAccount> {
        let query = self.callback(attempt).await?;
        if let Some(error) = query_value(&query, "error") {
            return Err(if error == "access_denied" {
                AppError::Unknown {
                    message: CANCELLED_MESSAGE.into(),
                }
            } else {
                AppError::parse(format!("ChatGPT sign-in failed ({error})."))
            });
        }
        let requested = attempt.known.as_ref().map(|known| known.client_id.as_str());
        let client_id = oauth::callback_client_id(&query, requested)?;
        let code = query_value(&query, "code")
            .ok_or_else(|| AppError::parse("ChatGPT sent no authorization code."))?;
        let tokens = self
            .token_request(&[
                ("grant_type", "authorization_code"),
                ("code", &code),
                ("redirect_uri", &attempt.redirect_uri),
                ("client_id", &client_id),
                ("code_verifier", &attempt.code_verifier),
                ("resource", &self.endpoints.api),
            ])
            .await?;
        let now = now_ms();
        let id_token = tokens
            .id_token
            .as_deref()
            .ok_or_else(|| AppError::parse("ChatGPT sent no ID token."))?;
        let claims = reflect_oauth::verify_id_token(
            id_token,
            &self.endpoints.issuer,
            &client_id,
            &attempt.nonce,
            now,
        )?;
        if attempt
            .known
            .as_ref()
            .is_some_and(|known| known.subject != claims.subject)
        {
            return Err(AppError::parse(
                "You signed in with a different ChatGPT account.",
            ));
        }
        let record = Record {
            client_id,
            subject: claims.subject,
            email: claims.email.clone(),
            access_token: Some(tokens.access_token.clone()),
            refresh_token: tokens.refresh_token.clone(),
            expires_at: tokens.expires_at(now),
            earliest_refresh_at: oauth::earliest_refresh_at(&tokens),
            scopes: tokens.scopes().unwrap_or_else(oauth::requested_scopes),
        };
        let lock = self.lock(&attempt.config_id);
        let _guard = lock.lock().await;
        self.write(&attempt.config_id, &record).await?;
        Ok(ChatGptAccount {
            email: claims.email,
            name: claims.name,
            plan_enabled: record.plan_enabled(),
        })
    }

    /// The attempt's callback, from the loopback listener or a pasted URL.
    async fn callback(&self, attempt: &Attempt) -> AppResult<String> {
        let mut pasted = attempt.pasted.lock().await;
        let query = tokio::select! {
            result = attempt.listener.next_callback(SIGN_IN_TIMEOUT) => match result {
                Ok(query) => query,
                Err(LoopbackError::Closed) => {
                    return Err(AppError::Unknown { message: CANCELLED_MESSAGE.into() });
                }
                Err(error) => return Err(error.into()),
            },
            Some(query) = pasted.recv() => query,
        };
        if query_value(&query, "state").as_deref() != Some(attempt.state.as_str()) {
            return Err(AppError::parse(
                "That callback is from a different sign-in.",
            ));
        }
        Ok(query)
    }

    /// A usable token of `record`, refreshed when needed.
    async fn valid_token(
        &self,
        config_id: &str,
        record: Record,
        rejected: Option<String>,
    ) -> AppResult<ChatGptToken> {
        let (Some(access_token), Some(refresh_token)) =
            (record.access_token.clone(), record.refresh_token.clone())
        else {
            return Err(reauth());
        };
        if rejected.as_deref() != Some(access_token.as_str())
            && !oauth::needs_refresh(record.expires_at, record.earliest_refresh_at, now_ms())
        {
            return Ok(ChatGptToken {
                access_token,
                plan_enabled: record.plan_enabled(),
            });
        }
        let result = self
            .token_request(&[
                ("grant_type", "refresh_token"),
                ("refresh_token", &refresh_token),
                ("client_id", &record.client_id),
                ("resource", &self.endpoints.api),
            ])
            .await;
        let tokens = match result {
            Ok(tokens) => tokens,
            Err(error @ AppError::Auth { .. }) => {
                self.write(config_id, &record.signed_out()).await?;
                return Err(error);
            }
            Err(error) => return Err(error),
        };
        let refreshed = Record {
            access_token: Some(tokens.access_token.clone()),
            refresh_token: tokens.refresh_token.clone().or(Some(refresh_token)),
            expires_at: tokens.expires_at(now_ms()),
            earliest_refresh_at: oauth::earliest_refresh_at(&tokens),
            scopes: tokens.scopes().unwrap_or_else(|| record.scopes.clone()),
            ..record
        };
        self.write(config_id, &refreshed).await?;
        Ok(ChatGptToken {
            access_token: tokens.access_token,
            plan_enabled: refreshed.plan_enabled(),
        })
    }

    async fn token_request(&self, form: &[(&str, &str)]) -> AppResult<TokenResponse> {
        let response = self
            .http
            .post(format!(
                "{}/api/accounts/oauth/token",
                self.endpoints.issuer
            ))
            .form(form)
            .send()
            .await?;
        let status = response.status().as_u16();
        let body = response.bytes().await?;
        if !(200..300).contains(&status) {
            return Err(oauth::token_error(status, &body));
        }
        serde_json::from_slice(&body)
            .map_err(|err| AppError::parse(format!("bad token response: {err}")))
    }

    /// Revokes the record's refresh token. Returns whether the server
    /// confirmed it; a record without one counts as revoked.
    async fn revoke(&self, record: &Record) -> bool {
        let Some(refresh_token) = &record.refresh_token else {
            return true;
        };
        self.http
            .post(format!(
                "{}/api/accounts/oauth/revoke",
                self.endpoints.issuer
            ))
            .form(&[
                ("token", refresh_token.as_str()),
                ("token_type_hint", "refresh_token"),
                ("client_id", &record.client_id),
            ])
            .send()
            .await
            .is_ok_and(|response| response.status().is_success())
    }

    async fn read(&self, config_id: &str) -> AppResult<Option<Record>> {
        let Some(json) = self.store.load(&record_name(config_id)).await? else {
            return Ok(None);
        };
        // An unreadable record reads as signed out.
        Ok(serde_json::from_str(&json).ok())
    }

    async fn write(&self, config_id: &str, record: &Record) -> AppResult<()> {
        let json = serde_json::to_string(record).expect("a record serializes");
        self.store.save(&record_name(config_id), &json).await
    }

    fn attempt(&self, attempt_id: &str) -> AppResult<Arc<Attempt>> {
        self.attempts()
            .get(attempt_id)
            .cloned()
            .ok_or_else(|| AppError::not_found("No ChatGPT sign-in is running."))
    }

    fn attempts(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Attempt>>> {
        self.attempts.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn lock(&self, config_id: &str) -> EntryLock {
        self.locks
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(config_id.to_owned())
            .or_default()
            .clone()
    }
}

#[cfg(test)]
mod tests;
