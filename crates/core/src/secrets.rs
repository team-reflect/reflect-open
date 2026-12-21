//! Secrets in the OS keychain (Plan 10): the only place BYOK API keys live.
//!
//! Per the product principles, credentials never touch markdown, Git, or
//! `.reflect/`. Rust exposes the keychain as an opaque name-to-value store (a
//! capability); which names exist and what they hold is `@reflect/core`
//! policy (see `ai/secrets.ts`).

use keyring_core::{Entry, Error};

use reflect_types::{AppError, AppResult};

use crate::Core;

/// The keychain service every Reflect secret is filed under.
const SERVICE: &str = "reflect-open";

/// Install this platform's native keychain as the default store.
fn init_store() -> keyring_core::Result<()> {
    #[cfg(target_os = "macos")]
    let store = apple_native_keyring_store::keychain::Store::new()?;
    #[cfg(target_os = "ios")]
    let store = apple_native_keyring_store::protected::Store::new()?;
    #[cfg(target_os = "windows")]
    let store = windows_native_keyring_store::Store::new()?;
    #[cfg(target_os = "android")]
    let store = android_native_keyring_store::Store::new()?;
    #[cfg(target_os = "linux")]
    let store = dbus_secret_service_keyring_store::Store::new()?;
    keyring_core::set_default_store(store);
    Ok(())
}

/// Installs the native store on first use, and retries if an earlier attempt failed.
pub(crate) fn entry(name: &str) -> AppResult<Entry> {
    let entry = match Entry::new(SERVICE, name) {
        Err(Error::NoDefaultStore) => init_store().and_then(|()| Entry::new(SERVICE, name)),
        other => other,
    };
    entry.map_err(|err| AppError::io(err.to_string()))
}

pub(crate) fn set_in(entry: &Entry, value: &str) -> AppResult<()> {
    entry
        .set_password(value)
        .map_err(|err| AppError::io(err.to_string()))
}

/// A missing entry is an expected state (key not configured yet), not an error.
pub(crate) fn get_from(entry: &Entry) -> AppResult<Option<String>> {
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(err) => Err(AppError::io(err.to_string())),
    }
}

/// Deleting a missing entry succeeds so the operation is idempotent
/// (retry-safe from the frontend).
pub(crate) fn delete_from(entry: &Entry) -> AppResult<()> {
    match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(err) => Err(AppError::io(err.to_string())),
    }
}

impl Core {
    /// Command: store `value` under `name`, replacing any prior value.
    pub async fn secret_set(&self, name: String, value: String) -> AppResult<()> {
        self.spawn_blocking(move || set_in(&entry(&name)?, &value))
            .await
    }

    /// Command: the secret stored under `name`, or `None` when there isn't one.
    pub async fn secret_get(&self, name: String) -> AppResult<Option<String>> {
        self.spawn_blocking(move || get_from(&entry(&name)?)).await
    }

    /// Command: remove the secret stored under `name`.
    pub async fn secret_delete(&self, name: String) -> AppResult<()> {
        self.spawn_blocking(move || delete_from(&entry(&name)?))
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Reply;
    use crate::test_support::core;
    use std::sync::Once;

    /// The default store is process-global, so install the mock once.
    fn use_mock_store() {
        static INSTALL: Once = Once::new();
        INSTALL.call_once(|| {
            keyring_core::set_default_store(keyring_core::mock::Store::new().unwrap());
        });
    }

    #[test]
    fn commands_round_trip_through_the_store() {
        use_mock_store();
        let core = core();
        core.runtime.block_on(async {
            let name = || "ai-api-key:round-trip".to_string();

            assert_eq!(core.secret_get(name()).await.unwrap(), None);

            core.secret_set(name(), "sk-secret".into()).await.unwrap();
            assert_eq!(
                core.secret_get(name()).await.unwrap(),
                Some("sk-secret".into())
            );

            core.secret_set(name(), "sk-rotated".into()).await.unwrap();
            assert_eq!(
                core.secret_get(name()).await.unwrap(),
                Some("sk-rotated".into())
            );

            core.secret_delete(name()).await.unwrap();
            assert_eq!(core.secret_get(name()).await.unwrap(), None);
            core.secret_delete(name()).await.unwrap();
        });
    }

    #[test]
    fn dispatch_round_trips_through_the_store() {
        use_mock_store();
        let core = core();
        core.runtime.block_on(async {
            let args = br#"{"name":"ai-api-key:dispatch","value":"sk-secret"}"#;
            assert_eq!(
                core.dispatch("secret_set", args, b"{}", None)
                    .await
                    .unwrap(),
                Reply::Json("null".into())
            );
            let args = br#"{"name":"ai-api-key:dispatch"}"#;
            assert_eq!(
                core.dispatch("secret_get", args, b"{}", None)
                    .await
                    .unwrap(),
                Reply::Json(r#""sk-secret""#.into())
            );
        });
    }

    #[test]
    fn store_failures_are_errors_not_missing_keys() {
        use_mock_store();
        let entry = entry("ai-api-key:failure").unwrap();
        let mock: &keyring_core::mock::Cred = entry.as_any().downcast_ref().unwrap();
        mock.set_error(Error::NoStorageAccess("locked".into()));
        assert!(get_from(&entry).is_err());
    }
}
