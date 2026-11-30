//! Concurrent detection orchestrator for local AI CLIs (`claude`, `codex`,
//! `gemini`) on macOS.
//!
//! Provider-specific auth probes and capability checks live in `claude.rs`,
//! `codex.rs`, and `gemini.rs`. Detection never sends prompts or reads raw
//! secret values.

use std::ffi::OsStr;
use std::process::Stdio;
use std::time::Duration;

use reflect_types::{LocalCliProvider, LocalCliStatus};
use tokio::process::Command;

use super::kill_process_group;
use super::path::resolve_path;
use super::{claude, codex, gemini};

pub(super) const PROBE_TIMEOUT: Duration = Duration::from_secs(3);

/// Detects all 3 local AI CLIs concurrently.
pub(super) async fn detect_all() -> Vec<LocalCliStatus> {
    claude::clear_capabilities_cache();
    let resolved_path = resolve_path().await;
    let (claude, codex, gemini) = tokio::join!(
        claude::detect(&resolved_path),
        codex::detect(&resolved_path),
        gemini::detect(&resolved_path),
    );
    vec![claude, codex, gemini]
}

/// Builds a probe `Command` placed in its own Unix process group with stdin
/// detached and stdout/stderr piped by default.
pub(super) fn new_probe_command(
    program: impl AsRef<OsStr>,
    resolved_path: Option<&str>,
) -> Command {
    let mut command = Command::new(program);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    if let Some(path) = resolved_path {
        command.env("PATH", path);
    }
    command
}

/// Spawns `command` and waits up to `timeout` for its output, killing its
/// entire Unix process group if the probe exceeds the deadline.
pub(super) async fn run_probe_with_timeout(
    mut command: Command,
    timeout: Duration,
) -> Option<std::process::Output> {
    let child = command.spawn().ok()?;
    let pid = child.id();
    match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(Ok(output)) => Some(output),
        Ok(Err(_)) => None,
        Err(_) => {
            if let Some(pid) = pid {
                kill_process_group(pid);
            }
            None
        }
    }
}

pub(super) fn not_installed(provider: LocalCliProvider) -> LocalCliStatus {
    LocalCliStatus {
        provider,
        installed: false,
        authenticated: false,
        binary_path: None,
        auth_method: None,
        subscription_label: None,
        models: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::detect_all;

    #[tokio::test]
    #[ignore = "live local-machine probe for installed claude/codex/gemini CLIs"]
    async fn live_detect_all_on_this_mac() {
        let statuses = detect_all().await;
        assert_eq!(statuses.len(), 3);
        eprintln!("live local CLI statuses: {statuses:#?}");
    }
}
