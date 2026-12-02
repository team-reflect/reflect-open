//! Sign in with ChatGPT. The app's one Rust process owns every ChatGPT token:
//! a per-entry async mutex makes each refresh run once for every window.

mod oauth;

use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use reflect_oauth_loopback::{Error as LoopbackError, Listener};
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
const REVOKE_ATTEMPTS: u32 = 3;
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

/// One entry's lock and its record, loaded on first use.
type Slot = Arc<tokio::sync::Mutex<Option<Option<Record>>>>;

/// The ChatGPT sign-ins and tokens of the app.
pub struct ChatGpt<S> {
    store: S,
    endpoints: Endpoints,
    http: reqwest::Client,
    attempts: Mutex<HashMap<String, Arc<Attempt>>>,
    next_attempt: AtomicU64,
    slots: Mutex<HashMap<String, Slot>>,
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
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
            next_attempt: AtomicU64::new(0),
            slots: Mutex::default(),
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
        let known = self.load(&config_id).await?;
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
            state: oauth::random_token(),
            nonce: oauth::random_token(),
            code_verifier: oauth::random_token(),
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
        let attempt_id = format!(
            "chatgpt-{}",
            self.next_attempt.fetch_add(1, Ordering::Relaxed)
        );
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
        if oauth::query_value(query, "state").as_deref() != Some(attempt.state.as_str()) {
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
        let slot = self.slot(&config_id);
        let mut guard = slot.lock().await;
        let mut record = match guard.take() {
            Some(record) => record,
            None => self.read(&config_id).await?,
        };
        let token = self.valid_token(&config_id, &mut record, rejected).await;
        *guard = Some(record);
        token
    }

    /// The models the account lists, in server order.
    pub async fn models(&self, config_id: String) -> AppResult<Vec<ChatGptModel>> {
        #[derive(Deserialize)]
        struct Listed {
            slug: Option<String>,
            display_name: Option<String>,
            visibility: Option<String>,
        }
        #[derive(Deserialize)]
        struct Body {
            #[serde(default)]
            models: Vec<Listed>,
        }
        let token = self.access_token(config_id, None).await?;
        let response = self
            .http
            .get(format!("{}/models", self.endpoints.api))
            .bearer_auth(token.access_token)
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(AppError::Network {
                message: format!("ChatGPT models request failed ({}).", response.status()),
            });
        }
        let body: Body = serde_json::from_slice(&response.bytes().await?)
            .map_err(|err| AppError::parse(format!("bad models response: {err}")))?;
        Ok(body
            .models
            .into_iter()
            .filter(|model| model.visibility.as_deref() == Some("list"))
            .filter_map(|model| {
                let id = model.slug.filter(|slug| !slug.is_empty())?;
                let label = model.display_name.filter(|name| !name.is_empty());
                Some(ChatGptModel {
                    label: label.unwrap_or_else(|| id.clone()),
                    id,
                })
            })
            .collect())
    }

    /// Revokes the tokens and clears them, keeping the client and account.
    /// Returns whether the server confirmed the revocation.
    pub async fn disconnect(&self, config_id: String) -> AppResult<bool> {
        let slot = self.slot(&config_id);
        let mut guard = slot.lock().await;
        let record = match guard.take() {
            Some(record) => record,
            None => self.read(&config_id).await?,
        };
        let Some(record) = record else {
            *guard = Some(None);
            return Ok(true);
        };
        let revoked = match &record.refresh_token {
            Some(refresh_token) => self.revoke(&record.client_id, refresh_token).await,
            None => true,
        };
        let signed_out = record.signed_out();
        *guard = Some(Some(signed_out.clone()));
        self.write(&config_id, &signed_out).await?;
        Ok(revoked)
    }

    /// Disconnects and deletes the entry's record.
    pub async fn remove(&self, config_id: String) -> AppResult<()> {
        self.disconnect(config_id.clone()).await?;
        self.store.delete(&record_name(&config_id)).await?;
        self.slots().remove(&config_id);
        Ok(())
    }

    async fn complete(&self, attempt: &Attempt) -> AppResult<ChatGptAccount> {
        let query = self.callback(attempt).await?;
        if let Some(error) = oauth::query_value(&query, "error") {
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
        let code = oauth::query_value(&query, "code")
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
        let claims = oauth::verify_id_token(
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
            earliest_refresh_at: tokens.earliest_refresh_at(),
            scopes: tokens.scopes().unwrap_or_default(),
        };
        let slot = self.slot(&attempt.config_id);
        let mut guard = slot.lock().await;
        self.write(&attempt.config_id, &record).await?;
        let account = ChatGptAccount {
            email: claims.email,
            name: claims.name,
            plan_enabled: record.plan_enabled(),
        };
        *guard = Some(Some(record));
        Ok(account)
    }

    /// The attempt's next callback with the right `state`, from the loopback
    /// listener or a pasted URL.
    async fn callback(&self, attempt: &Attempt) -> AppResult<String> {
        let mut pasted = attempt.pasted.lock().await;
        loop {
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
            if oauth::query_value(&query, "state").as_deref() == Some(attempt.state.as_str()) {
                return Ok(query);
            }
        }
    }

    /// Returns a usable token, refreshing `slot` when needed.
    async fn valid_token(
        &self,
        config_id: &str,
        slot: &mut Option<Record>,
        rejected: Option<String>,
    ) -> AppResult<ChatGptToken> {
        let reauth = || AppError::Auth {
            message: REAUTH_MESSAGE.into(),
        };
        let record = slot.as_ref().ok_or_else(reauth)?;
        let (Some(access_token), Some(refresh_token)) =
            (record.access_token.clone(), record.refresh_token.clone())
        else {
            return Err(reauth());
        };
        let rejected_now = rejected.as_deref() == Some(access_token.as_str());
        if !rejected_now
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
            Err(error) => {
                if matches!(error, AppError::Auth { .. }) {
                    let signed_out = record.signed_out();
                    if let Err(write_error) = self.write(config_id, &signed_out).await {
                        tracing::warn!(error = ?write_error, "saving the ChatGPT sign-out failed");
                    }
                    *slot = Some(signed_out);
                }
                return Err(error);
            }
        };
        let refreshed = Record {
            access_token: Some(tokens.access_token.clone()),
            refresh_token: tokens.refresh_token.clone().or(Some(refresh_token)),
            expires_at: tokens.expires_at(now_ms()),
            earliest_refresh_at: tokens.earliest_refresh_at(),
            scopes: tokens.scopes().unwrap_or_else(|| record.scopes.clone()),
            ..record.clone()
        };
        // The rotated refresh token stays in memory when the keychain write
        // fails; the next refresh saves it.
        if let Err(error) = self.write(config_id, &refreshed).await {
            tracing::warn!(?error, "saving refreshed ChatGPT tokens failed");
        }
        let token = ChatGptToken {
            access_token: tokens.access_token,
            plan_enabled: refreshed.plan_enabled(),
        };
        *slot = Some(refreshed);
        Ok(token)
    }

    async fn token_request(&self, form: &[(&str, &str)]) -> AppResult<oauth::TokenResponse> {
        let response = self
            .http
            .post(format!(
                "{}/api/accounts/oauth/token",
                self.endpoints.issuer
            ))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(oauth::form_body(form))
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

    /// Revokes `refresh_token`, retrying network failures with backoff.
    async fn revoke(&self, client_id: &str, refresh_token: &str) -> bool {
        let body = oauth::form_body(&[
            ("token", refresh_token),
            ("token_type_hint", "refresh_token"),
            ("client_id", client_id),
        ]);
        for attempt in 0..REVOKE_ATTEMPTS {
            let response = self
                .http
                .post(format!(
                    "{}/api/accounts/oauth/revoke",
                    self.endpoints.issuer
                ))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .body(body.clone())
                .send()
                .await;
            match response {
                Ok(response) if response.status().is_success() => return true,
                Ok(response) if response.status().is_client_error() => return false,
                _ => tokio::time::sleep(Duration::from_secs(1 << attempt)).await,
            }
        }
        false
    }

    /// The entry's record from the cache, or else from the keychain.
    async fn load(&self, config_id: &str) -> AppResult<Option<Record>> {
        let slot = self.slot(config_id);
        let mut guard = slot.lock().await;
        if let Some(record) = guard.as_ref() {
            return Ok(record.clone());
        }
        let record = self.read(config_id).await?;
        *guard = Some(record.clone());
        Ok(record)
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

    fn slots(&self) -> std::sync::MutexGuard<'_, HashMap<String, Slot>> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn slot(&self, config_id: &str) -> Slot {
        self.slots()
            .entry(config_id.to_owned())
            .or_default()
            .clone()
    }
}

#[cfg(test)]
mod tests;
