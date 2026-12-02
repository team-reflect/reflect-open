//! Sign in with ChatGPT commands over `reflect-chatgpt`, with the OS keychain
//! as its secret store.

use reflect_chatgpt::{ChatGpt, SecretStore};
use reflect_types::{
    AppError, AppResult, ChatGptAccount, ChatGptModel, ChatGptSignInStarted, ChatGptToken,
};

use crate::secrets::{delete_from, entry, get_from, set_in};
use crate::{Core, drain_autoreleased};

/// The OS keychain under Reflect's service name.
pub struct Keychain;

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tokio::task::spawn_blocking(move || drain_autoreleased(task))
        .await
        .map_err(|err| AppError::io(format!("blocking task panicked: {err}")))?
}

impl SecretStore for Keychain {
    async fn load(&self, name: &str) -> AppResult<Option<String>> {
        let name = name.to_owned();
        blocking(move || get_from(&entry(&name)?)).await
    }

    async fn save(&self, name: &str, value: &str) -> AppResult<()> {
        let (name, value) = (name.to_owned(), value.to_owned());
        blocking(move || set_in(&entry(&name)?, &value)).await
    }

    async fn delete(&self, name: &str) -> AppResult<()> {
        let name = name.to_owned();
        blocking(move || delete_from(&entry(&name)?)).await
    }
}

pub type ChatGptAuth = ChatGpt<Keychain>;

impl Core {
    /// Command: opens the loopback listener and returns the authorize page.
    pub async fn chatgpt_sign_in_start(
        &self,
        config_id: String,
        force_consent: bool,
        redirect: Option<String>,
    ) -> AppResult<ChatGptSignInStarted> {
        self.chatgpt
            .start_sign_in(config_id, force_consent, redirect)
            .await
    }

    /// Command: waits for the callback and stores the tokens.
    pub async fn chatgpt_sign_in_finish(&self, attempt_id: String) -> AppResult<ChatGptAccount> {
        self.chatgpt.finish_sign_in(attempt_id).await
    }

    /// Command: hands the sign-in a callback URL pasted from the browser.
    pub fn chatgpt_sign_in_submit(&self, attempt_id: String, url: String) -> AppResult<()> {
        self.chatgpt.submit_sign_in(attempt_id, url)
    }

    /// Command: ends a sign-in.
    pub fn chatgpt_sign_in_cancel(&self, attempt_id: String) {
        self.chatgpt.cancel_sign_in(attempt_id);
    }

    /// Command: a valid access token, refreshed once for every window.
    pub async fn chatgpt_access_token(
        &self,
        config_id: String,
        rejected: Option<String>,
    ) -> AppResult<ChatGptToken> {
        self.chatgpt.access_token(config_id, rejected).await
    }

    /// Command: the models the account lists.
    pub async fn chatgpt_models(&self, config_id: String) -> AppResult<Vec<ChatGptModel>> {
        self.chatgpt.models(config_id).await
    }

    /// Command: revokes and clears the tokens; returns whether the server confirmed.
    pub async fn chatgpt_disconnect(&self, config_id: String) -> AppResult<bool> {
        self.chatgpt.disconnect(config_id).await
    }

    /// Command: disconnects and deletes the keychain record.
    pub async fn chatgpt_remove(&self, config_id: String) -> AppResult<()> {
        self.chatgpt.remove(config_id).await
    }
}
