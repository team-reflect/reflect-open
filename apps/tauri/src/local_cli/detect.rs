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
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

use super::path::resolve_path;
use super::{child_exited_unreaped, claude, codex, gemini, kill_process_group};

pub(super) const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const PROBE_EXIT_POLL_INTERVAL: Duration = Duration::from_millis(10);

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

struct ProbeProcessGroupGuard {
    pgid: Option<u32>,
}

impl ProbeProcessGroupGuard {
    fn new(pgid: Option<u32>) -> Self {
        Self {
            pgid: pgid.filter(|&id| id > 0),
        }
    }

    fn kill_and_disarm(&mut self) {
        if let Some(pgid) = self.pgid.take() {
            kill_process_group(pgid);
        }
    }

    fn disarm(&mut self) {
        self.pgid = None;
    }
}

impl Drop for ProbeProcessGroupGuard {
    fn drop(&mut self) {
        self.kill_and_disarm();
    }
}

fn spawn_pipe_reader<R>(mut reader: R) -> tokio::task::JoinHandle<std::io::Result<Vec<u8>>>
where
    R: AsyncRead + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        let mut buffer = Vec::new();
        reader.read_to_end(&mut buffer).await?;
        Ok(buffer)
    })
}

async fn await_pipe(
    handle: &mut Option<tokio::task::JoinHandle<std::io::Result<Vec<u8>>>>,
) -> std::io::Result<Vec<u8>> {
    let Some(task) = handle.as_mut() else {
        return Ok(Vec::new());
    };
    match task.await {
        Ok(result) => result,
        Err(err) => Err(std::io::Error::other(err)),
    }
}

async fn wait_for_unreaped_exit(pid: Option<u32>) {
    let Some(pid) = pid else {
        return;
    };
    while !child_exited_unreaped(pid) {
        tokio::time::sleep(PROBE_EXIT_POLL_INTERVAL).await;
    }
}

/// Spawns `command` and waits up to `timeout` for its output, killing its
/// entire Unix process group before reaping the leader if the probe exceeds
/// the deadline.
pub(super) async fn run_probe_with_timeout(
    mut command: Command,
    timeout: Duration,
) -> Option<std::process::Output> {
    let mut child = command.spawn().ok()?;
    let pid = child.id();
    let mut pg_guard = ProbeProcessGroupGuard::new(pid);
    let mut stdout_task = child.stdout.take().map(spawn_pipe_reader);
    let mut stderr_task = child.stderr.take().map(spawn_pipe_reader);

    let completed = tokio::time::timeout(timeout, async {
        tokio::join!(
            await_pipe(&mut stdout_task),
            await_pipe(&mut stderr_task),
            wait_for_unreaped_exit(pid),
        )
    })
    .await;

    match completed {
        Ok((Ok(stdout), Ok(stderr), ())) => {
            pg_guard.disarm();
            let status = child.wait().await.ok()?;
            Some(std::process::Output {
                status,
                stdout,
                stderr,
            })
        }
        Ok((Err(_), _, ())) | Ok((_, Err(_), ())) | Err(_) => {
            if let Some(task) = stdout_task.take() {
                task.abort();
            }
            if let Some(task) = stderr_task.take() {
                task.abort();
            }
            // Leader is still unreaped here, so its PID/PGID remains reserved
            // by the OS and cannot have been recycled before signaling `-pgid`.
            if pid.is_some() {
                pg_guard.kill_and_disarm();
            } else {
                let _ = child.kill().await;
            }
            let _ = child.wait().await;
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
    use std::process::Stdio;
    use std::time::Duration;

    use super::{detect_all, new_probe_command, run_probe_with_timeout};

    fn process_exists(pid: u32) -> bool {
        std::process::Command::new("/bin/kill")
            .args(["-0", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|status| status.success())
    }

    #[tokio::test]
    async fn run_probe_with_timeout_returns_output_on_normal_exit() {
        let mut command = new_probe_command("/bin/sh", None);
        command.args(["-c", "printf 'hello-out'; printf 'hello-err' >&2; exit 0"]);

        let output = run_probe_with_timeout(command, Duration::from_secs(2))
            .await
            .expect("probe should succeed before timeout");
        assert!(output.status.success());
        assert_eq!(output.stdout, b"hello-out");
        assert_eq!(output.stderr, b"hello-err");
    }

    #[tokio::test]
    async fn run_probe_with_timeout_kills_leaked_helper_when_leader_exits_early() {
        let temp = tempfile::tempdir().expect("tempdir");
        let pid_file = temp.path().join("helper.pid");

        // Leader forks a background helper that keeps stdout/stderr open and
        // immediately exits 0. Because the leader remains unreaped until
        // timeout cleanup runs, killing `-pgid` must terminate the helper.
        let mut command = new_probe_command("/bin/sh", None);
        command.args([
            "-c",
            r#"/bin/sleep 30 & echo "$!" > "$1"; exit 0"#,
            "sh",
            &pid_file.to_string_lossy(),
        ]);

        let output = run_probe_with_timeout(command, Duration::from_millis(250)).await;
        assert!(
            output.is_none(),
            "probe must time out when a leaked helper holds stdout/stderr open"
        );

        let helper_pid: u32 = std::fs::read_to_string(&pid_file)
            .expect("read helper pid file")
            .trim()
            .parse()
            .expect("numeric helper pid");

        let deadline = tokio::time::Instant::now() + Duration::from_millis(500);
        while process_exists(helper_pid) && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let helper_alive = process_exists(helper_pid);
        if helper_alive {
            let _ = std::process::Command::new("/bin/kill")
                .args(["-KILL", &helper_pid.to_string()])
                .status();
        }
        assert!(
            !helper_alive,
            "leaked helper {helper_pid} must be terminated on probe timeout"
        );
    }

    #[tokio::test]
    #[ignore = "live local-machine probe for installed claude/codex/gemini CLIs"]
    async fn live_detect_all_on_this_mac() {
        let statuses = detect_all().await;
        assert_eq!(statuses.len(), 3);
        eprintln!("live local CLI statuses: {statuses:#?}");
    }
}
