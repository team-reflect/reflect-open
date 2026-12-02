//! OAuth loopback redirect listeners, keyed by attempt id.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use reflect_oauth_loopback::{Error, Listener};
use reflect_types::{AppError, AppResult, OauthLoopbackStarted};

use crate::Core;

/// How long one wait lasts before the attempt closes.
const WAIT_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// The open listeners and the counter that names new attempts.
#[derive(Default)]
pub struct OauthLoopbacks {
    listeners: Mutex<HashMap<String, Arc<Listener>>>,
    next_id: AtomicU64,
}

impl OauthLoopbacks {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Arc<Listener>>> {
        self.listeners
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

impl Core {
    /// Command: binds a loopback listener for `path` on `127.0.0.1` and
    /// returns its attempt id and port.
    pub async fn oauth_loopback_start(
        &self,
        path: String,
        redirect: Option<String>,
    ) -> AppResult<OauthLoopbackStarted> {
        let listener = Listener::bind(path, redirect).await?;
        let port = listener.port();
        let attempt_id = format!(
            "oauth-{}",
            self.oauth_loopbacks.next_id.fetch_add(1, Ordering::Relaxed)
        );
        self.oauth_loopbacks
            .lock()
            .insert(attempt_id.clone(), Arc::new(listener));
        Ok(OauthLoopbackStarted { attempt_id, port })
    }

    /// Command: the raw query string of the attempt's next valid callback.
    /// A timeout closes the attempt.
    pub async fn oauth_loopback_wait(&self, attempt_id: String) -> AppResult<String> {
        let listener = self
            .oauth_loopbacks
            .lock()
            .get(&attempt_id)
            .cloned()
            .ok_or_else(|| AppError::not_found(format!("no OAuth attempt {attempt_id}")))?;
        let result = listener.next_callback(WAIT_TIMEOUT).await;
        if result == Err(Error::Timeout) {
            let mut listeners = self.oauth_loopbacks.lock();
            if listeners
                .get(&attempt_id)
                .is_some_and(|current| Arc::ptr_eq(current, &listener))
            {
                listeners.remove(&attempt_id);
            }
        }
        Ok(result?)
    }

    /// Command: closes the attempt's listener (a no-op for an unknown id).
    pub fn oauth_loopback_cancel(&self, attempt_id: String) {
        if let Some(listener) = self.oauth_loopbacks.lock().remove(&attempt_id) {
            listener.close();
        }
    }
}
