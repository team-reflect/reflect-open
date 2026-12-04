//! The per-user config directory: the OS one, or `<app data dir>/config` on
//! Android, where the app sandbox has no other.

use std::path::PathBuf;

use reflect_types::{AppError, AppResult};

#[cfg(target_os = "android")]
static ANDROID_CONFIG_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Records `<app_data_dir>/config` as the config directory. The first call wins.
#[cfg(target_os = "android")]
pub(crate) fn set_android_config_dir(app_data_dir: &std::path::Path) {
    let _ = ANDROID_CONFIG_DIR.set(app_data_dir.join("config"));
}

pub(crate) fn config_dir() -> AppResult<PathBuf> {
    #[cfg(target_os = "android")]
    let dir = ANDROID_CONFIG_DIR.get().cloned();
    #[cfg(not(target_os = "android"))]
    let dir = dirs::config_dir();
    dir.ok_or_else(|| AppError::io("no OS config dir"))
}
