//! Provider-agnostic subprocess engine for local AI CLI runs on macOS.
//!
//! Every invocation runs inside a fresh `tempfile::TempDir` with its own Unix
//! process group (`process_group(0)`) so cancellation, timeout, or task drop
//! terminates the entire process tree cleanly before reaping the leader.
//! Provider-specific flags, auth, isolation policies, and JSONL schemas live in
//! `claude.rs`, `codex.rs`, and `gemini.rs`.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use reflect_types::events::EventName;
use reflect_types::{
    AppError, AppResult, LocalCliProvider, LocalCliRunRequest, LocalCliRunResult,
    LocalCliStreamEvent,
};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use super::path::{find_binary, resolve_path};
use super::{
    LocalCliRegistry, ProcessGroupSlot, child_exited_unreaped, claude, codex, gemini,
    kill_process_group, signal_process_group,
};

const DEFAULT_TIMEOUT_MS: u64 = 120_000;
const CANCEL_GRACE_PERIOD: Duration = Duration::from_millis(250);
const CANCEL_POLL_INTERVAL: Duration = Duration::from_millis(10);
const STDERR_DRAIN_TIMEOUT: Duration = Duration::from_millis(500);
const MAX_STDERR_BYTES: usize = 64 * 1024;

#[derive(Debug)]
pub(super) struct RunFailure {
    pub(super) kind: &'static str,
    pub(super) message: String,
}

impl RunFailure {
    pub(super) fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    fn into_app_error(self) -> AppError {
        match self.kind {
            "auth" => AppError::Auth {
                message: self.message,
            },
            "not_found" => AppError::NotFound {
                message: self.message,
            },
            "timeout" => AppError::Network {
                message: self.message,
            },
            "unsupported" => AppError::Parse {
                message: self.message,
            },
            _ => AppError::Unknown {
                message: self.message,
            },
        }
    }
}

pub(super) struct PreparedInvocation {
    pub(super) args: Vec<String>,
    pub(super) stdin_payload: String,
    pub(super) env_remove: Vec<&'static str>,
    pub(super) env_set: Vec<(&'static str, String)>,
}

#[derive(Default)]
pub(super) struct StreamState {
    accumulated_text: String,
    emitted_any_delta: bool,
    fallback_full_text: Option<String>,
    input_tokens: Option<u32>,
    output_tokens: Option<u32>,
    last_warning: Option<String>,
    terminal_error: Option<RunFailure>,
}

impl StreamState {
    pub(super) fn push_delta<R: tauri::Runtime>(
        &mut self,
        app: &AppHandle<R>,
        request_id: &str,
        delta: String,
    ) {
        if delta.is_empty() {
            return;
        }
        self.accumulated_text.push_str(&delta);
        self.emitted_any_delta = true;
        emit_event(
            app,
            LocalCliStreamEvent::TextDelta {
                request_id: request_id.to_owned(),
                delta,
            },
        );
    }

    pub(super) fn push_paragraph<R: tauri::Runtime>(
        &mut self,
        app: &AppHandle<R>,
        request_id: &str,
        text: String,
    ) {
        if text.is_empty() {
            return;
        }
        let delta = if self.accumulated_text.is_empty() {
            text
        } else {
            format!("\n\n{text}")
        };
        self.push_delta(app, request_id, delta);
    }

    pub(super) fn set_fallback_text(&mut self, text: String) {
        self.fallback_full_text = Some(text);
    }

    pub(super) fn merge_usage(&mut self, input_tokens: Option<u32>, output_tokens: Option<u32>) {
        if input_tokens.is_some() {
            self.input_tokens = input_tokens;
        }
        if output_tokens.is_some() {
            self.output_tokens = output_tokens;
        }
    }

    pub(super) fn record_warning(&mut self, message: String) {
        self.last_warning = Some(message);
    }

    pub(super) fn record_terminal_error(&mut self, failure: RunFailure) {
        self.terminal_error = Some(failure);
    }

    pub(super) fn terminal_error_message(&self) -> Option<&str> {
        self.terminal_error
            .as_ref()
            .map(|error| error.message.as_str())
    }

    pub(super) fn last_warning(&self) -> Option<&str> {
        self.last_warning.as_deref()
    }
}

struct ProcessGroupGuard {
    pgid_slot: Arc<ProcessGroupSlot>,
    owned_pgid: Option<u32>,
}

impl ProcessGroupGuard {
    fn new(pgid_slot: Arc<ProcessGroupSlot>, pgid: u32) -> Self {
        Self {
            pgid_slot,
            owned_pgid: (pgid > 0).then_some(pgid),
        }
    }

    fn mark_finished(&mut self) {
        self.pgid_slot.disarm();
        self.owned_pgid = None;
    }
}

impl Drop for ProcessGroupGuard {
    fn drop(&mut self) {
        self.pgid_slot.disarm();
        if let Some(pgid) = self.owned_pgid.take() {
            kill_process_group(pgid);
        }
    }
}

struct RegistryCleanupGuard<'a> {
    registry: &'a LocalCliRegistry,
    request_id: String,
    registration_id: u64,
}

impl Drop for RegistryCleanupGuard<'_> {
    fn drop(&mut self) {
        self.registry.remove(&self.request_id, self.registration_id);
    }
}

/// Runs a single streaming local AI CLI invocation, emitting `LocalCliStreamEvent`s
/// on `"local-cli:event"` and returning the final accumulated result.
pub(super) async fn run(
    app: &AppHandle,
    registry: &LocalCliRegistry,
    request: LocalCliRunRequest,
) -> AppResult<LocalCliRunResult> {
    let request_id = request.request_id.clone();
    match run_request(app, registry, request).await {
        Ok(result) => {
            emit_event(
                app,
                LocalCliStreamEvent::Done {
                    request_id,
                    text: result.text.clone(),
                    input_tokens: result.input_tokens,
                    output_tokens: result.output_tokens,
                },
            );
            Ok(result)
        }
        Err(failure) => {
            emit_event(
                app,
                LocalCliStreamEvent::Error {
                    request_id,
                    kind: failure.kind.to_owned(),
                    message: failure.message.clone(),
                },
            );
            Err(failure.into_app_error())
        }
    }
}

fn emit_event<R: tauri::Runtime>(app: &AppHandle<R>, event: LocalCliStreamEvent) {
    let _ = app.emit(EventName::LocalCliEvent.as_str(), &event);
}

fn binary_name(provider: LocalCliProvider) -> &'static str {
    match provider {
        LocalCliProvider::ClaudeCode => claude::BINARY_NAME,
        LocalCliProvider::Codex => codex::BINARY_NAME,
        LocalCliProvider::GeminiCli => gemini::BINARY_NAME,
    }
}

async fn prepare_invocation(
    request: &LocalCliRunRequest,
    binary: &Path,
    resolved_path: &str,
    temp_dir: &Path,
) -> Result<PreparedInvocation, RunFailure> {
    match request.provider {
        LocalCliProvider::ClaudeCode => {
            Ok(claude::prepare_invocation(request, binary, resolved_path).await)
        }
        LocalCliProvider::Codex => codex::prepare_invocation(request, temp_dir).await,
        LocalCliProvider::GeminiCli => gemini::prepare_invocation(request, temp_dir).await,
    }
}

fn handle_stdout_line<R: tauri::Runtime>(
    provider: LocalCliProvider,
    request_id: &str,
    line: &str,
    app: &AppHandle<R>,
    state: &mut StreamState,
) -> Option<RunFailure> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }

    match provider {
        LocalCliProvider::ClaudeCode => claude::handle_stdout_line(request_id, trimmed, app, state),
        LocalCliProvider::Codex => codex::handle_stdout_line(request_id, trimmed, app, state),
        LocalCliProvider::GeminiCli => gemini::handle_stdout_line(request_id, trimmed, app, state),
    }
}

fn classify_provider_exit(
    provider: LocalCliProvider,
    exit_code: Option<i32>,
    state: &StreamState,
    stderr_text: &str,
) -> Option<RunFailure> {
    match provider {
        LocalCliProvider::GeminiCli => gemini::classify_exit(exit_code, state, stderr_text),
        LocalCliProvider::ClaudeCode | LocalCliProvider::Codex => None,
    }
}

async fn run_request(
    app: &AppHandle,
    registry: &LocalCliRegistry,
    request: LocalCliRunRequest,
) -> Result<LocalCliRunResult, RunFailure> {
    let (registration_id, mut cancel_rx, pgid_slot) = registry.register(&request.request_id);
    let _cleanup = RegistryCleanupGuard {
        registry,
        request_id: request.request_id.clone(),
        registration_id,
    };

    if *cancel_rx.borrow() {
        return Err(RunFailure::new("cancelled", "Request was cancelled"));
    }

    let resolved_path = resolve_path().await;
    let binary_name = binary_name(request.provider);
    let binary = find_binary(binary_name, &resolved_path).ok_or_else(|| {
        RunFailure::new(
            "not_found",
            format!("`{binary_name}` CLI was not found on PATH"),
        )
    })?;

    let temp_dir = tempfile::tempdir()
        .map_err(|err| RunFailure::new("process", format!("Failed to create temp dir: {err}")))?;

    let prepared = prepare_invocation(&request, &binary, &resolved_path, temp_dir.path()).await?;

    if *cancel_rx.borrow() {
        return Err(RunFailure::new("cancelled", "Request was cancelled"));
    }

    let target = InvocationTarget {
        binary: &binary,
        binary_name,
        resolved_path: &resolved_path,
        work_dir: temp_dir.path(),
    };

    run_prepared_invocation(app, &request, &target, prepared, &mut cancel_rx, &pgid_slot).await
}

struct InvocationTarget<'a> {
    binary: &'a Path,
    binary_name: &'a str,
    resolved_path: &'a str,
    work_dir: &'a Path,
}

async fn run_prepared_invocation(
    app: &AppHandle,
    request: &LocalCliRunRequest,
    target: &InvocationTarget<'_>,
    prepared: PreparedInvocation,
    cancel_rx: &mut tokio::sync::watch::Receiver<bool>,
    pgid_slot: &Arc<ProcessGroupSlot>,
) -> Result<LocalCliRunResult, RunFailure> {
    let binary_name = target.binary_name;
    let mut command = Command::new(target.binary);
    command
        .args(&prepared.args)
        .current_dir(target.work_dir)
        .env("PATH", target.resolved_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .kill_on_drop(true);

    for env_key in &prepared.env_remove {
        command.env_remove(env_key);
    }
    for (env_key, env_val) in &prepared.env_set {
        command.env(env_key, env_val);
    }

    let mut child = command.spawn().map_err(|err| {
        if err.kind() == std::io::ErrorKind::NotFound {
            RunFailure::new(
                "not_found",
                format!("`{binary_name}` CLI could not be executed: {err}"),
            )
        } else {
            RunFailure::new("process", format!("Failed to start `{binary_name}`: {err}"))
        }
    })?;

    let pid = child.id().unwrap_or(0);
    pgid_slot.set(pid);
    // Declared after `child` so `ProcessGroupGuard` drops before `child` on
    // early exit or task cancellation, killing the process group before reap.
    let mut pg_guard = ProcessGroupGuard::new(Arc::clone(pgid_slot), pid);

    // Handle a cancel that raced right between the pre-spawn check and `spawn()`.
    if *cancel_rx.borrow() {
        terminate_child(&mut child, pgid_slot, &mut pg_guard).await;
        return Err(RunFailure::new("cancelled", "Request was cancelled"));
    }

    // Write stdin asynchronously so large prompts or base64 attachments never
    // block stdout/stderr draining.
    if let Some(mut stdin) = child.stdin.take() {
        let stdin_bytes = prepared.stdin_payload.into_bytes();
        tokio::spawn(async move {
            let _ = stdin.write_all(&stdin_bytes).await;
            let _ = stdin.shutdown().await;
        });
    }

    let stderr_handle = child.stderr.take().map(|mut stderr| {
        tokio::spawn(async move {
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 4096];
            while let Ok(read) = stderr.read(&mut chunk).await {
                if read == 0 {
                    break;
                }
                let remaining = MAX_STDERR_BYTES.saturating_sub(buffer.len());
                if remaining > 0 {
                    buffer.extend_from_slice(&chunk[..read.min(remaining)]);
                }
            }
            String::from_utf8_lossy(&buffer).into_owned()
        })
    });

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| RunFailure::new("process", "Child stdout pipe was unavailable"))?;
    let mut lines = BufReader::new(stdout).lines();

    let timeout = Duration::from_millis(request.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS));
    let deadline = tokio::time::sleep(timeout);
    tokio::pin!(deadline);

    let mut state = StreamState::default();

    loop {
        tokio::select! {
            biased;
            () = wait_for_cancel(cancel_rx) => {
                abort_stderr_and_terminate(stderr_handle, &mut child, pgid_slot, &mut pg_guard).await;
                return Err(RunFailure::new("cancelled", "Request was cancelled"));
            }
            () = &mut deadline => {
                abort_stderr_and_terminate(stderr_handle, &mut child, pgid_slot, &mut pg_guard).await;
                return Err(RunFailure::new(
                    "timeout",
                    format!("`{binary_name}` timed out after {}ms", timeout.as_millis()),
                ));
            }
            next_line = lines.next_line() => {
                match next_line {
                    Ok(Some(line)) => {
                        if let Some(abort) = handle_stdout_line(
                            request.provider,
                            &request.request_id,
                            &line,
                            app,
                            &mut state,
                        ) {
                            abort_stderr_and_terminate(
                                stderr_handle,
                                &mut child,
                                pgid_slot,
                                &mut pg_guard,
                            )
                            .await;
                            return Err(abort);
                        }
                    }
                    Ok(None) => break,
                    Err(err) => {
                        abort_stderr_and_terminate(
                            stderr_handle,
                            &mut child,
                            pgid_slot,
                            &mut pg_guard,
                        )
                        .await;
                        return Err(RunFailure::new(
                            "process",
                            format!("Error reading `{binary_name}` stdout: {err}"),
                        ));
                    }
                }
            }
        }
    }

    let (status, stderr_text) = match finish_child_after_stdout(
        &mut child,
        stderr_handle,
        cancel_rx,
        deadline,
        pgid_slot,
        &mut pg_guard,
    )
    .await
    {
        ChildFinishOutcome::Exited { status, stderr } => (status, stderr),
        ChildFinishOutcome::Cancelled => {
            return Err(RunFailure::new("cancelled", "Request was cancelled"));
        }
        ChildFinishOutcome::TimedOut => {
            return Err(RunFailure::new(
                "timeout",
                format!("`{binary_name}` timed out after {}ms", timeout.as_millis()),
            ));
        }
        ChildFinishOutcome::WaitError(err) => {
            return Err(RunFailure::new(
                "process",
                format!("Failed waiting for `{binary_name}`: {err}"),
            ));
        }
    };

    finalize_stream_result(
        request.provider,
        &request.request_id,
        status.code(),
        status.success(),
        &stderr_text,
        app,
        state,
    )
}

async fn abort_stderr_and_terminate(
    stderr_handle: Option<tokio::task::JoinHandle<String>>,
    child: &mut tokio::process::Child,
    pgid_slot: &ProcessGroupSlot,
    pg_guard: &mut ProcessGroupGuard,
) {
    if let Some(handle) = stderr_handle {
        handle.abort();
    }
    terminate_child(child, pgid_slot, pg_guard).await;
}

async fn wait_for_cancel(cancel_rx: &mut tokio::sync::watch::Receiver<bool>) {
    if *cancel_rx.borrow() {
        return;
    }
    while cancel_rx.changed().await.is_ok() {
        if *cancel_rx.borrow() {
            return;
        }
    }
    std::future::pending::<()>().await;
}

enum ChildFinishOutcome {
    Exited {
        status: std::process::ExitStatus,
        stderr: String,
    },
    Cancelled,
    TimedOut,
    WaitError(std::io::Error),
}

async fn finish_child_after_stdout(
    child: &mut tokio::process::Child,
    stderr_handle: Option<tokio::task::JoinHandle<String>>,
    cancel_rx: &mut tokio::sync::watch::Receiver<bool>,
    mut deadline: std::pin::Pin<&mut tokio::time::Sleep>,
    pgid_slot: &ProcessGroupSlot,
    pg_guard: &mut ProcessGroupGuard,
) -> ChildFinishOutcome {
    let mut stderr_text = String::new();

    if let Some(mut handle) = stderr_handle {
        // Wait for stderr to finish OR for the leader to exit (still unreaped).
        // Checking exit with `WNOWAIT` avoids prematurely killing a leader that
        // closed stdout early while keeping the PGID reserved if a leaked
        // helper still holds stderr open.
        let leader_pid = child.id().unwrap_or(0);
        let mut stderr_done = false;
        let mut leader_exited = leader_pid == 0 || child_exited_unreaped(leader_pid);

        while !stderr_done && !leader_exited {
            tokio::select! {
                biased;
                () = wait_for_cancel(cancel_rx) => {
                    abort_stderr_and_terminate(Some(handle), child, pgid_slot, pg_guard).await;
                    return ChildFinishOutcome::Cancelled;
                }
                () = &mut deadline => {
                    abort_stderr_and_terminate(Some(handle), child, pgid_slot, pg_guard).await;
                    return ChildFinishOutcome::TimedOut;
                }
                res = &mut handle => {
                    stderr_text = res.unwrap_or_default();
                    stderr_done = true;
                }
                () = tokio::time::sleep(CANCEL_POLL_INTERVAL) => {
                    leader_exited = child_exited_unreaped(leader_pid);
                }
            }
        }

        if !stderr_done {
            // Leader has exited (still unreaped). Give stderr a short drain
            // window; if it times out, a leaked helper in the process group is
            // holding stderr open. Disarm and SIGKILL `-pgid` *before* reaping
            // the leader so the PGID cannot have been recycled and the leader's
            // exit status is preserved.
            let drain_deadline = tokio::time::sleep(STDERR_DRAIN_TIMEOUT);
            tokio::pin!(drain_deadline);
            tokio::select! {
                biased;
                () = wait_for_cancel(cancel_rx) => {
                    abort_stderr_and_terminate(Some(handle), child, pgid_slot, pg_guard).await;
                    return ChildFinishOutcome::Cancelled;
                }
                () = &mut deadline => {
                    abort_stderr_and_terminate(Some(handle), child, pgid_slot, pg_guard).await;
                    return ChildFinishOutcome::TimedOut;
                }
                res = &mut handle => {
                    stderr_text = res.unwrap_or_default();
                }
                () = &mut drain_deadline => {
                    handle.abort();
                    let pgid = pgid_slot.disarm().or_else(|| child.id());
                    if let Some(pgid) = pgid {
                        kill_process_group(pgid);
                    }
                }
            }
        }
    }

    // Disarm the shared PGID slot *before* calling `child.wait()` so no
    // concurrent `local_cli_cancel` can signal this process group once `wait()`
    // reaps the PID.
    pgid_slot.disarm();
    if *cancel_rx.borrow() {
        terminate_child(child, pgid_slot, pg_guard).await;
        return ChildFinishOutcome::Cancelled;
    }

    // Wait for process exit, still respecting timeout and cancellation.
    let status = tokio::select! {
        biased;
        () = wait_for_cancel(cancel_rx) => {
            terminate_child(child, pgid_slot, pg_guard).await;
            return ChildFinishOutcome::Cancelled;
        }
        () = &mut deadline => {
            terminate_child(child, pgid_slot, pg_guard).await;
            return ChildFinishOutcome::TimedOut;
        }
        res = child.wait() => {
            pg_guard.mark_finished();
            res
        }
    };

    match status {
        Ok(status) => ChildFinishOutcome::Exited {
            status,
            stderr: stderr_text,
        },
        Err(err) => ChildFinishOutcome::WaitError(err),
    }
}

async fn terminate_child(
    child: &mut tokio::process::Child,
    pgid_slot: &ProcessGroupSlot,
    pg_guard: &mut ProcessGroupGuard,
) {
    // Disarm the shared PGID slot first so no concurrent `cancel()` can signal
    // concurrently or after we reap `child`.
    let pgid = pgid_slot.disarm().or_else(|| child.id());
    if let Some(pgid) = pgid {
        signal_process_group(pgid, "-TERM");
        let start = tokio::time::Instant::now();
        while !child_exited_unreaped(pgid) && start.elapsed() < CANCEL_GRACE_PERIOD {
            tokio::time::sleep(CANCEL_POLL_INTERVAL).await;
        }
        // Leader is still unreaped here, so its PGID cannot have been recycled.
        // Send SIGKILL to `-pgid` unconditionally to kill an unresponsive
        // leader or any lingering helper subprocesses before reaping.
        kill_process_group(pgid);
    } else {
        let _ = child.kill().await;
    }
    let _ = child.wait().await;
    pg_guard.mark_finished();
}

pub(super) async fn write_optional_system_prompt(
    temp_dir: &Path,
    system_prompt: Option<&str>,
) -> Result<Option<PathBuf>, RunFailure> {
    let Some(prompt) = non_empty_trimmed(system_prompt) else {
        return Ok(None);
    };
    let path = temp_dir.join("system.md");
    tokio::fs::write(&path, prompt).await.map_err(|err| {
        RunFailure::new("process", format!("Failed writing system prompt: {err}"))
    })?;
    Ok(Some(path))
}

pub(super) fn non_empty_trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|text| !text.is_empty())
}

pub(super) fn normalized_model(model: Option<&str>) -> Option<&str> {
    non_empty_trimmed(model).filter(|value| !value.eq_ignore_ascii_case("default"))
}

pub(super) fn first_non_empty<'a>(candidates: &[Option<&'a str>]) -> Option<&'a str> {
    candidates
        .iter()
        .flatten()
        .map(|value| value.trim())
        .find(|value| !value.is_empty())
}

pub(super) fn json_u32(value: Option<&Value>) -> Option<u32> {
    value
        .and_then(Value::as_u64)
        .and_then(|num| u32::try_from(num).ok())
}

pub(super) fn looks_like_auth_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("authentication_failed")
        || lower.contains("401 unauthorized")
        || lower.contains("status 401")
        || lower.contains("http 401")
        || lower.contains("not logged in")
        || lower.contains("please run /login")
        || lower.contains("invalid api key")
        || lower.contains("unauthenticated")
        || lower.contains("fatalauthenticationerror")
        || (lower.contains("401") && lower.contains("unauthorized"))
        || (lower.contains("token") && lower.contains("expired"))
}

pub(super) fn finalize_stream_result<R: tauri::Runtime>(
    provider: LocalCliProvider,
    request_id: &str,
    exit_code: Option<i32>,
    exit_success: bool,
    stderr_text: &str,
    app: &AppHandle<R>,
    state: StreamState,
) -> Result<LocalCliRunResult, RunFailure> {
    if let Some(failure) = classify_provider_exit(provider, exit_code, &state, stderr_text) {
        return Err(failure);
    }

    if let Some(error) = state.terminal_error {
        return Err(error);
    }

    if !exit_success {
        return Err(classify_exit_failure(
            exit_code,
            state.last_warning.as_deref(),
            stderr_text,
        ));
    }

    let final_text = if state.emitted_any_delta {
        state.accumulated_text
    } else if let Some(fallback) = state.fallback_full_text {
        if !fallback.is_empty() {
            emit_event(
                app,
                LocalCliStreamEvent::TextDelta {
                    request_id: request_id.to_owned(),
                    delta: fallback.clone(),
                },
            );
        }
        fallback
    } else {
        state.accumulated_text
    };

    Ok(LocalCliRunResult {
        text: final_text,
        input_tokens: state.input_tokens,
        output_tokens: state.output_tokens,
    })
}

fn classify_exit_failure(
    exit_code: Option<i32>,
    last_warning: Option<&str>,
    stderr_text: &str,
) -> RunFailure {
    let trimmed_stderr = stderr_text.trim();
    let trimmed_warning = non_empty_trimmed(last_warning);

    // Check stderr and warning for authentication failures before falling back
    // to a generic non-fatal warning as a `"process"` error.
    if !trimmed_stderr.is_empty() && looks_like_auth_error(trimmed_stderr) {
        return RunFailure::new("auth", trimmed_stderr);
    }
    if let Some(warning) = trimmed_warning
        && looks_like_auth_error(warning)
    {
        return RunFailure::new("auth", warning);
    }

    let message = first_non_empty(&[trimmed_warning, Some(trimmed_stderr)])
        .map(str::to_owned)
        .unwrap_or_else(|| {
            format!(
                "CLI process exited with status {}",
                exit_code
                    .map(|code| code.to_string())
                    .unwrap_or_else(|| "unknown".into())
            )
        });
    RunFailure::new("process", message)
}

#[cfg(test)]
pub(super) mod test_support {
    use reflect_types::{LocalCliProvider, LocalCliRunRequest};

    pub(in crate::local_cli) fn sample_request(provider: LocalCliProvider) -> LocalCliRunRequest {
        LocalCliRunRequest {
            request_id: "req-1".into(),
            provider,
            model: Some("default".into()),
            system_prompt: Some("You are concise.".into()),
            prompt: "Hello world".into(),
            attachments: Vec::new(),
            timeout_ms: None,
        }
    }

    pub(in crate::local_cli) fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("mock app")
    }
}

#[cfg(test)]
mod tests {
    use std::process::Stdio;
    use std::sync::Arc;
    use std::time::Duration;

    use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

    use super::{
        ChildFinishOutcome, ProcessGroupGuard, RegistryCleanupGuard, finish_child_after_stdout,
        terminate_child,
    };
    use crate::local_cli::{LocalCliRegistry, ProcessGroupSlot};

    #[test]
    fn registry_signals_cancellation_for_active_request() {
        let registry = LocalCliRegistry::default();
        let (_reg_id, rx, _pgid) = registry.register("req-cancel");
        assert!(!*rx.borrow());
        registry.cancel("req-cancel");
        assert!(*rx.borrow());
    }

    #[test]
    fn registry_honors_cancel_arriving_before_register() {
        let registry = LocalCliRegistry::default();
        registry.cancel("req-early");
        let (_reg_id, rx, _pgid) = registry.register("req-early");
        assert!(
            *rx.borrow(),
            "early cancel tombstone must mark run cancelled"
        );

        // Tombstone is consumed once; a later reuse of the id starts active.
        let (_reg_id_next, rx_next, _pgid_next) = registry.register("req-early");
        assert!(!*rx_next.borrow());
    }

    #[test]
    fn registry_cleanup_guard_does_not_remove_replacement_run_or_record_tombstone() {
        let registry = LocalCliRegistry::default();
        let (reg_a, rx_a, _pgid_a) = registry.register("req-dup");
        let guard_a = RegistryCleanupGuard {
            registry: &registry,
            request_id: "req-dup".to_owned(),
            registration_id: reg_a,
        };

        // Run B replaces run A under the same request_id (which cancels run A).
        let (reg_b, rx_b, _pgid_b) = registry.register("req-dup");
        assert_ne!(reg_a, reg_b);
        assert!(*rx_a.borrow());
        assert!(!*rx_b.borrow());

        // Late-exiting run A drops its cleanup guard; run B must remain active.
        drop(guard_a);
        assert!(!*rx_b.borrow());

        // Cancelling "req-dup" must cancel run B rather than recording an early-cancel tombstone.
        registry.cancel("req-dup");
        assert!(*rx_b.borrow());

        // Prove no tombstone was left behind: a new run under the same id starts active.
        let (_reg_c, rx_c, _pgid_c) = registry.register("req-dup");
        assert!(!*rx_c.borrow());
    }

    #[test]
    fn process_group_slot_disarm_is_idempotent_before_reap() {
        let slot = ProcessGroupSlot::default();
        assert_eq!(slot.disarm(), None);
        slot.set(4242);
        assert_eq!(slot.disarm(), Some(4242));
        assert_eq!(slot.disarm(), None);
        // Safe no-op once disarmed.
        slot.signal_terminate();
    }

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
    async fn terminate_child_disarms_pgid_slot_before_reaping() {
        let registry = LocalCliRegistry::default();
        let (_reg_id, _rx, pgid_slot) = registry.register("req-sleep");

        let mut child = tokio::process::Command::new("/bin/sleep")
            .arg("60")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .expect("spawn sleep");
        let pid = child.id().expect("child pid");
        pgid_slot.set(pid);
        let mut pg_guard = ProcessGroupGuard::new(Arc::clone(&pgid_slot), pid);

        terminate_child(&mut child, &pgid_slot, &mut pg_guard).await;

        assert_eq!(
            pgid_slot.disarm(),
            None,
            "pgid slot must be disarmed before child is reaped"
        );
        assert_eq!(child.id(), None, "child must be reaped by terminate_child");
        // Post-reap cancellation must be a safe no-op.
        registry.cancel("req-sleep");
    }

    #[tokio::test]
    async fn terminate_child_kills_background_helper_when_leader_exits_on_sigterm() {
        let registry = LocalCliRegistry::default();
        let (_reg_id, _rx, pgid_slot) = registry.register("req-helper-term");

        // Leader spawns a background helper in the same process group that
        // ignores SIGTERM, prints its PID, and exits 0 cleanly on SIGTERM.
        let mut child = tokio::process::Command::new("/bin/sh")
            .args([
                "-c",
                "trap 'exit 0' TERM; /bin/sh -c 'trap \"\" TERM; exec /bin/sleep 30' >/dev/null 2>&1 & echo $!; wait",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .expect("spawn shell leader");
        let pid = child.id().expect("child pid");
        pgid_slot.set(pid);
        let mut pg_guard = ProcessGroupGuard::new(Arc::clone(&pgid_slot), pid);

        let stdout = child.stdout.take().expect("stdout");
        let mut lines = BufReader::new(stdout).lines();
        let helper_pid: u32 = lines
            .next_line()
            .await
            .expect("read helper pid")
            .expect("helper pid line")
            .trim()
            .parse()
            .expect("numeric helper pid");
        // Wait briefly until the helper has installed its SIGTERM ignore trap.
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(
            process_exists(helper_pid),
            "helper pid {helper_pid} should be alive before terminate_child"
        );

        terminate_child(&mut child, &pgid_slot, &mut pg_guard).await;

        let helper_alive = process_exists(helper_pid);
        if helper_alive {
            let _ = std::process::Command::new("/bin/kill")
                .args(["-KILL", &helper_pid.to_string()])
                .status();
        }
        assert!(
            !helper_alive,
            "background helper {helper_pid} must be killed before leader is reaped"
        );
        assert_eq!(child.id(), None, "leader must be reaped");
    }

    #[tokio::test]
    async fn finish_child_kills_leaked_stderr_helper_before_reaping_and_preserves_exit_zero() {
        let registry = LocalCliRegistry::default();
        let (_reg_id, mut cancel_rx, pgid_slot) = registry.register("req-helper-stderr");

        // Leader spawns a background helper that keeps stderr open (stdout -> /dev/null),
        // prints the helper PID to stdout, and immediately exits 0.
        let mut child = tokio::process::Command::new("/bin/sh")
            .args(["-c", "/bin/sleep 30 >/dev/null & echo $!; exit 0"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .process_group(0)
            .spawn()
            .expect("spawn shell leader");
        let pid = child.id().expect("child pid");
        pgid_slot.set(pid);
        let mut pg_guard = ProcessGroupGuard::new(Arc::clone(&pgid_slot), pid);

        let stderr_handle = child.stderr.take().map(|mut stderr| {
            tokio::spawn(async move {
                let mut buf = String::new();
                let _ = stderr.read_to_string(&mut buf).await;
                buf
            })
        });

        let stdout = child.stdout.take().expect("stdout");
        let mut lines = BufReader::new(stdout).lines();
        let helper_pid: u32 = lines
            .next_line()
            .await
            .expect("read helper pid")
            .expect("helper pid line")
            .trim()
            .parse()
            .expect("numeric helper pid");
        // Drain stdout to EOF (just like `run_prepared_invocation` does).
        assert_eq!(lines.next_line().await.expect("eof"), None);
        assert!(
            process_exists(helper_pid),
            "helper pid {helper_pid} should still be holding stderr open"
        );

        let deadline = tokio::time::sleep(Duration::from_secs(5));
        tokio::pin!(deadline);
        let outcome = finish_child_after_stdout(
            &mut child,
            stderr_handle,
            &mut cancel_rx,
            deadline,
            &pgid_slot,
            &mut pg_guard,
        )
        .await;

        let helper_alive = process_exists(helper_pid);
        if helper_alive {
            let _ = std::process::Command::new("/bin/kill")
                .args(["-KILL", &helper_pid.to_string()])
                .status();
        }

        match outcome {
            ChildFinishOutcome::Exited { status, .. } => {
                assert!(
                    status.success(),
                    "leader exit status 0 must be preserved, got {status:?}"
                );
            }
            other => panic!(
                "expected Exited outcome, got {}",
                match other {
                    ChildFinishOutcome::Cancelled => "Cancelled",
                    ChildFinishOutcome::TimedOut => "TimedOut",
                    ChildFinishOutcome::WaitError(_) => "WaitError",
                    ChildFinishOutcome::Exited { .. } => unreachable!(),
                }
            ),
        }
        assert!(
            !helper_alive,
            "leaked stderr helper {helper_pid} must be killed before leader is reaped"
        );
        assert_eq!(pgid_slot.disarm(), None);
        assert_eq!(child.id(), None, "leader must be reaped");
    }
}
