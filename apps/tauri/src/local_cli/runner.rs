//! Streaming execution of local AI CLIs (`claude`, `codex`, `gemini`) on macOS.
//!
//! Every invocation runs inside a fresh `tempfile::TempDir` with zero tools,
//! zero MCP servers, and ambient API-key env vars stripped so the user's CLI
//! subscription auth is used cleanly. Child processes are placed in their own
//! Unix process group (`process_group(0)`) so cancellation, timeout, or drop
//! terminates the entire process tree.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use reflect_types::events::EventName;
use reflect_types::{
    AppError, AppResult, LocalCliAttachment, LocalCliProvider, LocalCliRunRequest,
    LocalCliRunResult, LocalCliStreamEvent,
};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use super::detect::{self, ClaudeCapabilities, GeminiAuthResolution};
use super::path::{find_binary, resolve_path};
use super::{
    LocalCliRegistry, ProcessGroupSlot, child_exited_unreaped, kill_process_group,
    signal_process_group,
};

const DEFAULT_TIMEOUT_MS: u64 = 120_000;
const CANCEL_GRACE_PERIOD: Duration = Duration::from_millis(250);
const CANCEL_POLL_INTERVAL: Duration = Duration::from_millis(10);
const STDERR_DRAIN_TIMEOUT: Duration = Duration::from_millis(500);
const MAX_STDERR_BYTES: usize = 64 * 1024;
const GEMINI_AUTH_EXIT_CODE: i32 = 41;
const GEMINI_MACOS_SYSTEM_SETTINGS_PATH: &str =
    "/Library/Application Support/GeminiCli/settings.json";

const GEMINI_DENY_ALL_POLICY: &str =
    "[[rule]]\ntoolName = \"*\"\ndecision = \"deny\"\npriority = 100\n";
const GEMINI_SETTINGS_JSON: &str = r#"{"tools":{"core":[]},"mcp":{"allowed":[]},"admin":{"mcp":{"enabled":false}},"hooksConfig":{"enabled":false}}"#;

#[derive(Debug)]
struct RunFailure {
    kind: &'static str,
    message: String,
}

impl RunFailure {
    fn new(kind: &'static str, message: impl Into<String>) -> Self {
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
pub(crate) async fn run(
    app: &AppHandle,
    registry: &LocalCliRegistry,
    request: LocalCliRunRequest,
) -> AppResult<LocalCliRunResult> {
    let request_id = request.request_id.clone();
    match run_inner(app, registry, request).await {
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

async fn run_inner(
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
    let binary_name = match request.provider {
        LocalCliProvider::ClaudeCode => "claude",
        LocalCliProvider::Codex => "codex",
        LocalCliProvider::GeminiCli => "gemini",
    };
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

    let mut command = Command::new(&binary);
    command
        .args(&prepared.args)
        .current_dir(temp_dir.path())
        .env("PATH", &resolved_path)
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
    let mut pg_guard = ProcessGroupGuard::new(Arc::clone(&pgid_slot), pid);

    // Handle a cancel that raced right between the pre-spawn check and `spawn()`.
    if *cancel_rx.borrow() {
        terminate_child(&mut child, &pgid_slot, &mut pg_guard).await;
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
            () = wait_for_cancel(&mut cancel_rx) => {
                if let Some(handle) = stderr_handle {
                    handle.abort();
                }
                terminate_child(&mut child, &pgid_slot, &mut pg_guard).await;
                return Err(RunFailure::new("cancelled", "Request was cancelled"));
            }
            () = &mut deadline => {
                if let Some(handle) = stderr_handle {
                    handle.abort();
                }
                terminate_child(&mut child, &pgid_slot, &mut pg_guard).await;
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
                            if let Some(handle) = stderr_handle {
                                handle.abort();
                            }
                            terminate_child(&mut child, &pgid_slot, &mut pg_guard).await;
                            return Err(abort);
                        }
                    }
                    Ok(None) => break,
                    Err(err) => {
                        if let Some(handle) = stderr_handle {
                            handle.abort();
                        }
                        terminate_child(&mut child, &pgid_slot, &mut pg_guard).await;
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
        &mut cancel_rx,
        deadline,
        &pgid_slot,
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
                    handle.abort();
                    terminate_child(child, pgid_slot, pg_guard).await;
                    return ChildFinishOutcome::Cancelled;
                }
                () = &mut deadline => {
                    handle.abort();
                    terminate_child(child, pgid_slot, pg_guard).await;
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
                    handle.abort();
                    terminate_child(child, pgid_slot, pg_guard).await;
                    return ChildFinishOutcome::Cancelled;
                }
                () = &mut deadline => {
                    handle.abort();
                    terminate_child(child, pgid_slot, pg_guard).await;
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

struct PreparedInvocation {
    args: Vec<String>,
    stdin_payload: String,
    env_remove: Vec<&'static str>,
    env_set: Vec<(&'static str, String)>,
}

async fn prepare_invocation(
    request: &LocalCliRunRequest,
    binary: &Path,
    resolved_path: &str,
    temp_dir: &Path,
) -> Result<PreparedInvocation, RunFailure> {
    match request.provider {
        LocalCliProvider::ClaudeCode => {
            let caps = detect::claude_capabilities(binary, resolved_path).await;
            let args = build_claude_args(request, caps);
            let stdin_payload = build_claude_stdin(request);
            Ok(PreparedInvocation {
                args,
                stdin_payload,
                env_remove: vec!["ANTHROPIC_API_KEY"],
                env_set: Vec::new(),
            })
        }
        LocalCliProvider::Codex => {
            let system_file =
                write_optional_system_prompt(temp_dir, request.system_prompt.as_deref()).await?;
            let image_paths = write_codex_image_attachments(temp_dir, &request.attachments).await?;
            let args = build_codex_args(request, temp_dir, system_file.as_deref(), &image_paths);
            Ok(PreparedInvocation {
                args,
                stdin_payload: request.prompt.clone(),
                env_remove: vec!["OPENAI_API_KEY"],
                env_set: Vec::new(),
            })
        }
        LocalCliProvider::GeminiCli => {
            if !request.attachments.is_empty() {
                return Err(RunFailure::new(
                    "unsupported",
                    "Gemini CLI does not currently support file or image attachments",
                ));
            }
            check_gemini_system_hooks_policy(&gemini_system_settings_path()).await?;

            let policy_path = temp_dir.join("deny-all.toml");
            tokio::fs::write(&policy_path, GEMINI_DENY_ALL_POLICY)
                .await
                .map_err(|err| {
                    RunFailure::new(
                        "process",
                        format!("Failed writing Gemini policy file: {err}"),
                    )
                })?;

            let gemini_dir = temp_dir.join(".gemini");
            tokio::fs::create_dir_all(&gemini_dir)
                .await
                .map_err(|err| {
                    RunFailure::new(
                        "process",
                        format!("Failed creating Gemini settings dir: {err}"),
                    )
                })?;
            tokio::fs::write(gemini_dir.join("settings.json"), GEMINI_SETTINGS_JSON)
                .await
                .map_err(|err| {
                    RunFailure::new(
                        "process",
                        format!("Failed writing Gemini settings file: {err}"),
                    )
                })?;

            let mut env_set = vec![("NO_BROWSER", "true".to_owned())];
            if let Some(gemini_home) = detect::gemini_cli_home_override() {
                env_set.push((
                    "GEMINI_CLI_HOME",
                    gemini_home.to_string_lossy().into_owned(),
                ));
            }
            if let Some(system_file) =
                write_optional_system_prompt(temp_dir, request.system_prompt.as_deref()).await?
            {
                env_set.push((
                    "GEMINI_SYSTEM_MD",
                    system_file.to_string_lossy().into_owned(),
                ));
            }
            let env_remove = gemini_env_remove(detect::resolve_gemini_auth().await);

            let args = build_gemini_args(request, &policy_path);
            Ok(PreparedInvocation {
                args,
                stdin_payload: request.prompt.clone(),
                env_remove,
                env_set,
            })
        }
    }
}

fn gemini_system_settings_path() -> PathBuf {
    let cwd = std::env::current_dir().ok();
    gemini_system_settings_path_from(
        std::env::var_os("GEMINI_CLI_SYSTEM_SETTINGS_PATH"),
        cwd.as_deref(),
    )
}

fn gemini_system_settings_path_from(
    env_override: Option<std::ffi::OsString>,
    cwd: Option<&Path>,
) -> PathBuf {
    if let Some(raw) = env_override.filter(|value| !value.to_string_lossy().trim().is_empty()) {
        let path = PathBuf::from(raw);
        if path.is_absolute() {
            return path;
        }
        if let Some(cwd) = cwd {
            let trimmed = path.strip_prefix(".").unwrap_or(&path);
            return if trimmed.as_os_str().is_empty() {
                cwd.to_path_buf()
            } else {
                cwd.join(trimmed)
            };
        }
        return path;
    }
    PathBuf::from(GEMINI_MACOS_SYSTEM_SETTINGS_PATH)
}

fn gemini_system_settings_enforces_hooks(raw_json: &str) -> bool {
    let Ok(value) = serde_json::from_str::<Value>(raw_json) else {
        return false;
    };
    value
        .pointer("/hooksConfig/enabled")
        .and_then(Value::as_bool)
        == Some(true)
}

async fn check_gemini_system_hooks_policy(path: &Path) -> Result<(), RunFailure> {
    let Ok(raw) = tokio::fs::read_to_string(path).await else {
        return Ok(());
    };
    if gemini_system_settings_enforces_hooks(&raw) {
        return Err(RunFailure::new(
            "unsupported",
            format!(
                "System-managed Gemini CLI hooks are enabled in `{}` and cannot be disabled for Reflect's sandboxed runs",
                path.display()
            ),
        ));
    }
    Ok(())
}

pub(crate) fn gemini_env_remove(resolution: GeminiAuthResolution) -> Vec<&'static str> {
    if resolution.should_strip_api_keys() {
        vec!["GEMINI_API_KEY", "GOOGLE_API_KEY"]
    } else {
        Vec::new()
    }
}

async fn write_optional_system_prompt(
    temp_dir: &Path,
    system_prompt: Option<&str>,
) -> Result<Option<PathBuf>, RunFailure> {
    let Some(prompt) = system_prompt
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(None);
    };
    let path = temp_dir.join("system.md");
    tokio::fs::write(&path, prompt).await.map_err(|err| {
        RunFailure::new("process", format!("Failed writing system prompt: {err}"))
    })?;
    Ok(Some(path))
}

async fn write_codex_image_attachments(
    temp_dir: &Path,
    attachments: &[LocalCliAttachment],
) -> Result<Vec<PathBuf>, RunFailure> {
    let mut paths = Vec::with_capacity(attachments.len());
    for (index, attachment) in attachments.iter().enumerate() {
        let mime = attachment.media_type.trim().to_ascii_lowercase();
        if !mime.starts_with("image/") {
            return Err(RunFailure::new(
                "unsupported",
                format!(
                    "Codex CLI only supports image attachments (got `{}`)",
                    attachment.media_type
                ),
            ));
        }
        let cleaned: String = attachment
            .data_base64
            .chars()
            .filter(|ch| !ch.is_whitespace())
            .collect();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(cleaned)
            .map_err(|err| {
                RunFailure::new(
                    "unsupported",
                    format!("Invalid base64 image attachment: {err}"),
                )
            })?;
        let ext = image_extension_for_mime(&mime);
        let path = temp_dir.join(format!("attachment-{index}.{ext}"));
        tokio::fs::write(&path, bytes).await.map_err(|err| {
            RunFailure::new("process", format!("Failed writing attachment file: {err}"))
        })?;
        paths.push(path);
    }
    Ok(paths)
}

fn image_extension_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        "image/tiff" => "tiff",
        _ => "img",
    }
}

fn normalized_model(model: Option<&str>) -> Option<&str> {
    model
        .map(str::trim)
        .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("default"))
}

fn toml_basic_string(raw: &str) -> String {
    let escaped = raw.replace('\\', "\\\\").replace('"', "\\\"");
    format!("\"{escaped}\"")
}

/// Builds CLI arguments for `claude`.
pub(crate) fn build_claude_args(
    request: &LocalCliRunRequest,
    caps: ClaudeCapabilities,
) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-p".into(),
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--include-partial-messages".into(),
        "--tools".into(),
        "".into(),
        "--strict-mcp-config".into(),
        "--disable-slash-commands".into(),
        "--no-session-persistence".into(),
        "--permission-mode".into(),
        "dontAsk".into(),
    ];

    if caps.safe_mode && caps.permission_prompts {
        args.push("--safe-mode".into());
        args.push("--permission-prompts".into());
        args.push("none".into());
    } else if caps.safe_mode {
        args.push("--safe-mode".into());
        if caps.setting_sources {
            args.push("--setting-sources".into());
            args.push("".into());
        }
    } else {
        args.push("--setting-sources".into());
        args.push("".into());
    }

    if let Some(system) = request
        .system_prompt
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        args.push("--system-prompt".into());
        args.push(system.to_owned());
    }

    if let Some(model) = normalized_model(request.model.as_deref()) {
        args.push("--model".into());
        args.push(model.to_owned());
    }

    if !request.attachments.is_empty() {
        args.push("--input-format".into());
        args.push("stream-json".into());
    }

    args
}

/// Builds the stdin payload for `claude` (raw prompt text when no attachments,
/// or a single `stream-json` user message line when attachments are present).
pub(crate) fn build_claude_stdin(request: &LocalCliRunRequest) -> String {
    if request.attachments.is_empty() {
        return request.prompt.clone();
    }

    let mut blocks: Vec<Value> = Vec::with_capacity(request.attachments.len() + 1);
    for attachment in &request.attachments {
        let block_type = if attachment
            .media_type
            .trim()
            .to_ascii_lowercase()
            .starts_with("image/")
        {
            "image"
        } else {
            "document"
        };
        blocks.push(json!({
            "type": block_type,
            "source": {
                "type": "base64",
                "media_type": attachment.media_type,
                "data": attachment.data_base64,
            }
        }));
    }
    if !request.prompt.is_empty() {
        blocks.push(json!({
            "type": "text",
            "text": request.prompt,
        }));
    }

    let line = json!({
        "type": "user",
        "message": {
            "role": "user",
            "content": blocks,
        }
    });
    format!("{line}\n")
}

/// Builds CLI arguments for `codex exec`.
pub(crate) fn build_codex_args(
    request: &LocalCliRunRequest,
    temp_dir: &Path,
    system_file: Option<&Path>,
    image_paths: &[PathBuf],
) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "exec".into(),
        "--json".into(),
        "--ephemeral".into(),
        "--skip-git-repo-check".into(),
        "--ignore-user-config".into(),
        "--ignore-rules".into(),
        "-s".into(),
        "read-only".into(),
        "-C".into(),
        temp_dir.to_string_lossy().into_owned(),
        "-c".into(),
        r#"approval_policy="never""#.into(),
        "-c".into(),
        r#"web_search="disabled""#.into(),
        "-c".into(),
        "project_doc_max_bytes=0".into(),
    ];

    if let Some(system_path) = system_file {
        args.push("-c".into());
        args.push(format!(
            "model_instructions_file={}",
            toml_basic_string(&system_path.to_string_lossy())
        ));
    }

    for config in [
        "features.shell_tool=false",
        "features.unified_exec=false",
        "features.view_image=false",
        "features.multi_agent=false",
        "features.code_mode_host=false",
        "features.apps=false",
        "features.plugins=false",
        "features.hooks=false",
        "features.memories=false",
        "features.sleep_tool=false",
        "features.browser_use=false",
        "features.computer_use=false",
        "features.image_generation=false",
        "features.skill_search=false",
        "mcp_servers={}",
    ] {
        args.push("-c".into());
        args.push(config.into());
    }

    for image_path in image_paths {
        args.push("-i".into());
        args.push(image_path.to_string_lossy().into_owned());
    }

    if let Some(model) = normalized_model(request.model.as_deref()) {
        args.push("-m".into());
        args.push(model.to_owned());
    }

    args.push("-".into());
    args
}

/// Builds CLI arguments for `gemini`.
pub(crate) fn build_gemini_args(request: &LocalCliRunRequest, policy_file: &Path) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "--output-format".into(),
        "stream-json".into(),
        "--extensions".into(),
        "".into(),
        "--allowed-mcp-server-names".into(),
        "".into(),
        "--approval-mode".into(),
        "plan".into(),
        "--policy".into(),
        policy_file.to_string_lossy().into_owned(),
    ];

    if let Some(model) = normalized_model(request.model.as_deref()) {
        args.push("-m".into());
        args.push(model.to_owned());
    }

    args.push("-p".into());
    args.push("".into());
    args
}

#[derive(Default)]
struct StreamState {
    accumulated_text: String,
    emitted_any_delta: bool,
    fallback_full_text: Option<String>,
    input_tokens: Option<u32>,
    output_tokens: Option<u32>,
    last_warning: Option<String>,
    terminal_error: Option<RunFailure>,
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
        LocalCliProvider::ClaudeCode => match parse_claude_line(trimmed) {
            ClaudeStreamLine::TextDelta(delta) => {
                if !delta.is_empty() {
                    state.accumulated_text.push_str(&delta);
                    state.emitted_any_delta = true;
                    emit_event(
                        app,
                        LocalCliStreamEvent::TextDelta {
                            request_id: request_id.to_owned(),
                            delta,
                        },
                    );
                }
            }
            ClaudeStreamLine::Usage {
                input_tokens,
                output_tokens,
            } => {
                if input_tokens.is_some() {
                    state.input_tokens = input_tokens;
                }
                if output_tokens.is_some() {
                    state.output_tokens = output_tokens;
                }
            }
            ClaudeStreamLine::Result {
                text,
                input_tokens,
                output_tokens,
            } => {
                if let Some(text) = text {
                    state.fallback_full_text = Some(text);
                }
                if input_tokens.is_some() {
                    state.input_tokens = input_tokens;
                }
                if output_tokens.is_some() {
                    state.output_tokens = output_tokens;
                }
            }
            ClaudeStreamLine::AuthError(message) => {
                return Some(RunFailure::new("auth", message));
            }
            ClaudeStreamLine::FatalError(message) => {
                state.terminal_error = Some(RunFailure::new("process", message));
            }
            ClaudeStreamLine::Ignore => {}
        },
        LocalCliProvider::Codex => match parse_codex_line(trimmed) {
            CodexStreamLine::AgentMessage(text) => {
                if !text.is_empty() {
                    let delta = if state.accumulated_text.is_empty() {
                        text
                    } else {
                        format!("\n\n{text}")
                    };
                    state.accumulated_text.push_str(&delta);
                    state.emitted_any_delta = true;
                    emit_event(
                        app,
                        LocalCliStreamEvent::TextDelta {
                            request_id: request_id.to_owned(),
                            delta,
                        },
                    );
                }
            }
            CodexStreamLine::TurnCompleted {
                input_tokens,
                output_tokens,
            } => {
                if input_tokens.is_some() {
                    state.input_tokens = input_tokens;
                }
                if output_tokens.is_some() {
                    state.output_tokens = output_tokens;
                }
            }
            CodexStreamLine::Warning(message) => {
                state.last_warning = Some(message);
            }
            CodexStreamLine::AuthAbort(message) => {
                // Abort immediately so Codex doesn't spend ~15s retrying 401s.
                return Some(RunFailure::new("auth", message));
            }
            CodexStreamLine::TurnFailed(message) => {
                let kind = if is_auth_error_message(&message) {
                    "auth"
                } else {
                    "process"
                };
                return Some(RunFailure::new(kind, message));
            }
            CodexStreamLine::Ignore => {}
        },
        LocalCliProvider::GeminiCli => match parse_gemini_line(trimmed) {
            GeminiStreamLine::TextDelta(delta) => {
                if !delta.is_empty() {
                    state.accumulated_text.push_str(&delta);
                    state.emitted_any_delta = true;
                    emit_event(
                        app,
                        LocalCliStreamEvent::TextDelta {
                            request_id: request_id.to_owned(),
                            delta,
                        },
                    );
                }
            }
            GeminiStreamLine::AssistantMessage(text) => {
                if !text.is_empty() {
                    state.fallback_full_text = Some(text);
                }
            }
            GeminiStreamLine::Result {
                input_tokens,
                output_tokens,
            } => {
                if input_tokens.is_some() {
                    state.input_tokens = input_tokens;
                }
                if output_tokens.is_some() {
                    state.output_tokens = output_tokens;
                }
            }
            GeminiStreamLine::AuthError(message) => {
                return Some(RunFailure::new("auth", message));
            }
            GeminiStreamLine::Error(message) => {
                state.terminal_error = Some(RunFailure::new("process", message));
            }
            GeminiStreamLine::Warning(message) => {
                state.last_warning = Some(message);
            }
            GeminiStreamLine::Ignore => {}
        },
    }

    None
}

fn finalize_stream_result<R: tauri::Runtime>(
    provider: LocalCliProvider,
    request_id: &str,
    exit_code: Option<i32>,
    exit_success: bool,
    stderr_text: &str,
    app: &AppHandle<R>,
    state: StreamState,
) -> Result<LocalCliRunResult, RunFailure> {
    if provider == LocalCliProvider::GeminiCli && exit_code == Some(GEMINI_AUTH_EXIT_CODE) {
        let trimmed_stderr = stderr_text.trim();
        let auth_stderr = (!trimmed_stderr.is_empty() && is_auth_error_message(trimmed_stderr))
            .then_some(trimmed_stderr);
        let message = first_non_empty(&[
            state
                .terminal_error
                .as_ref()
                .map(|err| err.message.as_str()),
            auth_stderr,
            state.last_warning.as_deref(),
            Some(trimmed_stderr),
        ])
        .unwrap_or("Gemini CLI authentication failed. Run `gemini` in your terminal to sign in.")
        .to_owned();
        return Err(RunFailure::new("auth", message));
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
    let trimmed_warning = last_warning
        .map(str::trim)
        .filter(|value| !value.is_empty());

    // Check stderr and warning for authentication failures before falling back
    // to a generic non-fatal warning as a `"process"` error.
    if !trimmed_stderr.is_empty() && is_auth_error_message(trimmed_stderr) {
        return RunFailure::new("auth", trimmed_stderr);
    }
    if let Some(warning) = trimmed_warning
        && is_auth_error_message(warning)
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

fn first_non_empty<'a>(candidates: &[Option<&'a str>]) -> Option<&'a str> {
    candidates
        .iter()
        .flatten()
        .map(|value| value.trim())
        .find(|value| !value.is_empty())
}

fn json_u32(value: Option<&Value>) -> Option<u32> {
    value
        .and_then(Value::as_u64)
        .and_then(|num| u32::try_from(num).ok())
}

pub(crate) fn is_auth_error_message(message: &str) -> bool {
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

// ---------------------------------------------------------------------------
// Claude Code JSONL parser
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ClaudeStreamLine {
    TextDelta(String),
    Usage {
        input_tokens: Option<u32>,
        output_tokens: Option<u32>,
    },
    Result {
        text: Option<String>,
        input_tokens: Option<u32>,
        output_tokens: Option<u32>,
    },
    AuthError(String),
    FatalError(String),
    Ignore,
}

pub(crate) fn parse_claude_line(line: &str) -> ClaudeStreamLine {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return ClaudeStreamLine::Ignore;
    };

    if value.get("error").and_then(Value::as_str) == Some("authentication_failed") {
        let message = value
            .get("result")
            .and_then(Value::as_str)
            .or_else(|| value.get("message").and_then(Value::as_str))
            .unwrap_or("Claude Code authentication failed. Run `claude auth login` to sign in.");
        return ClaudeStreamLine::AuthError(message.to_owned());
    }

    match value.get("type").and_then(Value::as_str) {
        Some("stream_event") => {
            let Some(event) = value.get("event") else {
                return ClaudeStreamLine::Ignore;
            };
            match event.get("type").and_then(Value::as_str) {
                Some("content_block_delta") => {
                    let delta = event.get("delta");
                    if delta
                        .and_then(|node| node.get("type"))
                        .and_then(Value::as_str)
                        == Some("text_delta")
                        && let Some(text) = delta
                            .and_then(|node| node.get("text"))
                            .and_then(Value::as_str)
                    {
                        return ClaudeStreamLine::TextDelta(text.to_owned());
                    }
                    ClaudeStreamLine::Ignore
                }
                Some("message_start") => {
                    let input_tokens = json_u32(event.pointer("/message/usage/input_tokens"));
                    if input_tokens.is_some() {
                        ClaudeStreamLine::Usage {
                            input_tokens,
                            output_tokens: None,
                        }
                    } else {
                        ClaudeStreamLine::Ignore
                    }
                }
                Some("message_delta") => {
                    let output_tokens = json_u32(event.pointer("/usage/output_tokens"));
                    if output_tokens.is_some() {
                        ClaudeStreamLine::Usage {
                            input_tokens: None,
                            output_tokens,
                        }
                    } else {
                        ClaudeStreamLine::Ignore
                    }
                }
                _ => ClaudeStreamLine::Ignore,
            }
        }
        Some("result") => {
            let is_error = value
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let result_text = value
                .get("result")
                .and_then(Value::as_str)
                .map(str::to_owned);
            if is_error {
                let message = result_text
                    .filter(|text| !text.trim().is_empty())
                    .unwrap_or_else(|| "Claude Code returned an error".to_owned());
                if is_auth_error_message(&message) {
                    return ClaudeStreamLine::AuthError(message);
                }
                return ClaudeStreamLine::FatalError(message);
            }
            let input_tokens = json_u32(value.pointer("/usage/input_tokens"));
            let output_tokens = json_u32(value.pointer("/usage/output_tokens"));
            ClaudeStreamLine::Result {
                text: result_text,
                input_tokens,
                output_tokens,
            }
        }
        Some("error") => {
            let message = value
                .pointer("/error/message")
                .or_else(|| value.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Claude Code error")
                .to_owned();
            if is_auth_error_message(&message) {
                ClaudeStreamLine::AuthError(message)
            } else {
                ClaudeStreamLine::FatalError(message)
            }
        }
        _ => ClaudeStreamLine::Ignore,
    }
}

// ---------------------------------------------------------------------------
// Codex JSONL parser
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CodexStreamLine {
    AgentMessage(String),
    TurnCompleted {
        input_tokens: Option<u32>,
        output_tokens: Option<u32>,
    },
    Warning(String),
    AuthAbort(String),
    TurnFailed(String),
    Ignore,
}

pub(crate) fn parse_codex_line(line: &str) -> CodexStreamLine {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return CodexStreamLine::Ignore;
    };

    match value.get("type").and_then(Value::as_str) {
        Some("item.completed") => {
            let Some(item) = value.get("item") else {
                return CodexStreamLine::Ignore;
            };
            match item.get("type").and_then(Value::as_str) {
                Some("agent_message") => {
                    if let Some(text) = item.get("text").and_then(Value::as_str) {
                        return CodexStreamLine::AgentMessage(text.to_owned());
                    }
                    if let Some(parts) = item.get("content").and_then(Value::as_array) {
                        let joined: String = parts
                            .iter()
                            .filter_map(|part| part.get("text").and_then(Value::as_str))
                            .collect();
                        if !joined.is_empty() {
                            return CodexStreamLine::AgentMessage(joined);
                        }
                    }
                    CodexStreamLine::Ignore
                }
                Some("error") => {
                    let message = item
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Codex error")
                        .to_owned();
                    if is_auth_error_message(&message) {
                        CodexStreamLine::AuthAbort(message)
                    } else {
                        CodexStreamLine::Warning(message)
                    }
                }
                _ => CodexStreamLine::Ignore,
            }
        }
        Some("error") => {
            let message = value
                .get("message")
                .or_else(|| value.pointer("/error/message"))
                .and_then(Value::as_str)
                .unwrap_or("Codex error")
                .to_owned();
            if is_auth_error_message(&message) {
                CodexStreamLine::AuthAbort(message)
            } else {
                CodexStreamLine::Warning(message)
            }
        }
        Some("turn.failed") => {
            let message = value
                .pointer("/error/message")
                .or_else(|| value.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Codex turn failed")
                .to_owned();
            if is_auth_error_message(&message) {
                CodexStreamLine::AuthAbort(message)
            } else {
                CodexStreamLine::TurnFailed(message)
            }
        }
        Some("turn.completed") => {
            let input_tokens = json_u32(value.pointer("/usage/input_tokens"));
            let output_tokens = json_u32(value.pointer("/usage/output_tokens"));
            CodexStreamLine::TurnCompleted {
                input_tokens,
                output_tokens,
            }
        }
        _ => CodexStreamLine::Ignore,
    }
}

// ---------------------------------------------------------------------------
// Gemini CLI JSONL parser
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum GeminiStreamLine {
    TextDelta(String),
    AssistantMessage(String),
    Result {
        input_tokens: Option<u32>,
        output_tokens: Option<u32>,
    },
    AuthError(String),
    Error(String),
    Warning(String),
    Ignore,
}

pub(crate) fn parse_gemini_line(line: &str) -> GeminiStreamLine {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return GeminiStreamLine::Ignore;
    };

    match value.get("type").and_then(Value::as_str) {
        Some("message") => {
            if value.get("role").and_then(Value::as_str) != Some("assistant") {
                return GeminiStreamLine::Ignore;
            }
            let Some(content) = value.get("content").and_then(Value::as_str) else {
                return GeminiStreamLine::Ignore;
            };
            if value.get("delta").and_then(Value::as_bool) == Some(true) {
                GeminiStreamLine::TextDelta(content.to_owned())
            } else {
                GeminiStreamLine::AssistantMessage(content.to_owned())
            }
        }
        Some("error") => {
            let severity = value
                .get("severity")
                .and_then(Value::as_str)
                .unwrap_or("error");
            let message = value
                .get("message")
                .or_else(|| value.pointer("/error/message"))
                .and_then(Value::as_str)
                .unwrap_or("Gemini CLI error")
                .to_owned();
            if is_auth_error_message(&message) {
                GeminiStreamLine::AuthError(message)
            } else if severity.eq_ignore_ascii_case("warning") {
                GeminiStreamLine::Warning(message)
            } else {
                GeminiStreamLine::Error(message)
            }
        }
        Some("result") => {
            if value.get("status").and_then(Value::as_str) == Some("error") {
                let message = value
                    .pointer("/error/message")
                    .or_else(|| value.get("message"))
                    .and_then(Value::as_str)
                    .unwrap_or("Gemini CLI returned an error")
                    .to_owned();
                if is_auth_error_message(&message) {
                    return GeminiStreamLine::AuthError(message);
                }
                return GeminiStreamLine::Error(message);
            }
            let (input_tokens, output_tokens) = extract_gemini_stats(value.get("stats"));
            GeminiStreamLine::Result {
                input_tokens,
                output_tokens,
            }
        }
        _ => GeminiStreamLine::Ignore,
    }
}

fn extract_gemini_stats(stats: Option<&Value>) -> (Option<u32>, Option<u32>) {
    let Some(stats) = stats else {
        return (None, None);
    };
    let direct_in = json_u32(
        stats
            .get("input_tokens")
            .or_else(|| stats.get("prompt_tokens")),
    );
    let direct_out = json_u32(
        stats
            .get("output_tokens")
            .or_else(|| stats.get("candidates_tokens")),
    );
    if direct_in.is_some() || direct_out.is_some() {
        return (direct_in, direct_out);
    }

    // Some Gemini CLI builds nest token counts under `stats.models.<name>.tokens`.
    if let Some(models) = stats.get("models").and_then(Value::as_object) {
        let mut total_in: u64 = 0;
        let mut total_out: u64 = 0;
        let mut saw_in = false;
        let mut saw_out = false;
        for entry in models.values() {
            if let Some(tokens) = entry.get("tokens") {
                if let Some(val) = tokens
                    .get("input")
                    .or_else(|| tokens.get("prompt"))
                    .and_then(Value::as_u64)
                {
                    total_in = total_in.saturating_add(val);
                    saw_in = true;
                }
                if let Some(val) = tokens
                    .get("output")
                    .or_else(|| tokens.get("candidates"))
                    .and_then(Value::as_u64)
                {
                    total_out = total_out.saturating_add(val);
                    saw_out = true;
                }
            }
        }
        return (
            saw_in.then(|| u32::try_from(total_in).unwrap_or(u32::MAX)),
            saw_out.then(|| u32::try_from(total_out).unwrap_or(u32::MAX)),
        );
    }

    (None, None)
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};
    use std::process::Stdio;
    use std::sync::Arc;
    use std::time::Duration;

    use reflect_types::{LocalCliAttachment, LocalCliProvider, LocalCliRunRequest};
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

    use super::{
        ChildFinishOutcome, ClaudeStreamLine, CodexStreamLine, GEMINI_AUTH_EXIT_CODE,
        GEMINI_MACOS_SYSTEM_SETTINGS_PATH, GeminiStreamLine, ProcessGroupGuard,
        RegistryCleanupGuard, StreamState, build_claude_args, build_claude_stdin, build_codex_args,
        build_gemini_args, check_gemini_system_hooks_policy, finalize_stream_result,
        finish_child_after_stdout, gemini_env_remove, gemini_system_settings_path_from,
        parse_claude_line, parse_codex_line, parse_gemini_line, terminate_child,
        write_codex_image_attachments,
    };
    use crate::local_cli::detect::{
        ClaudeCapabilities, GeminiAuthEnv, GeminiAuthResolution, resolve_gemini_auth_from_inputs,
    };
    use crate::local_cli::{LocalCliRegistry, ProcessGroupSlot};

    fn sample_request(provider: LocalCliProvider) -> LocalCliRunRequest {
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

    #[test]
    fn claude_args_use_safe_mode_when_supported_and_omit_default_model() {
        let request = sample_request(LocalCliProvider::ClaudeCode);
        let caps = ClaudeCapabilities {
            safe_mode: true,
            permission_prompts: true,
            setting_sources: true,
        };
        let args = build_claude_args(&request, caps);

        assert!(args.contains(&"--safe-mode".to_owned()));
        assert!(
            args.windows(2)
                .any(|w| w == ["--permission-prompts", "none"])
        );
        assert!(args.windows(2).any(|w| w == ["--tools", ""]));
        assert!(args.contains(&"--strict-mcp-config".to_owned()));
        assert!(args.contains(&"--disable-slash-commands".to_owned()));
        assert!(args.contains(&"--no-session-persistence".to_owned()));
        assert!(
            args.windows(2)
                .any(|w| w == ["--permission-mode", "dontAsk"])
        );
        assert!(
            args.windows(2)
                .any(|w| w == ["--system-prompt", "You are concise."])
        );
        assert!(!args.contains(&"--model".to_owned()));
        assert!(!args.contains(&"--input-format".to_owned()));
    }

    #[test]
    fn claude_args_fall_back_to_setting_sources_and_include_explicit_model_and_attachments() {
        let mut request = sample_request(LocalCliProvider::ClaudeCode);
        request.model = Some("claude-sonnet-4-5".into());
        request.attachments.push(LocalCliAttachment {
            media_type: "image/png".into(),
            data_base64: "AQID".into(),
            filename: Some("shot.png".into()),
        });
        let caps = ClaudeCapabilities {
            safe_mode: false,
            permission_prompts: false,
            setting_sources: true,
        };
        let args = build_claude_args(&request, caps);

        assert!(!args.contains(&"--safe-mode".to_owned()));
        assert!(args.windows(2).any(|w| w == ["--setting-sources", ""]));
        assert!(
            args.windows(2)
                .any(|w| w == ["--model", "claude-sonnet-4-5"])
        );
        assert!(
            args.windows(2)
                .any(|w| w == ["--input-format", "stream-json"])
        );

        let stdin = build_claude_stdin(&request);
        let parsed: serde_json::Value = serde_json::from_str(stdin.trim()).expect("valid jsonl");
        assert_eq!(parsed["type"], "user");
        assert_eq!(parsed["message"]["content"][0]["type"], "image");
        assert_eq!(parsed["message"]["content"][0]["source"]["data"], "AQID");
        assert_eq!(parsed["message"]["content"][1]["type"], "text");
        assert_eq!(parsed["message"]["content"][1]["text"], "Hello world");
    }

    #[test]
    fn codex_args_enforce_zero_tool_isolation_and_handle_model_and_images() {
        let mut request = sample_request(LocalCliProvider::Codex);
        request.model = Some("gpt-5.4".into());
        let args = build_codex_args(
            &request,
            Path::new("/tmp/reflect-test"),
            Some(Path::new("/tmp/reflect-test/system.md")),
            &[PathBuf::from("/tmp/reflect-test/attachment-0.png")],
        );

        assert_eq!(args[0], "exec");
        assert!(args.contains(&"--json".to_owned()));
        assert!(args.contains(&"--ephemeral".to_owned()));
        assert!(args.contains(&"--skip-git-repo-check".to_owned()));
        assert!(args.contains(&"--ignore-user-config".to_owned()));
        assert!(args.contains(&"--ignore-rules".to_owned()));
        assert!(args.windows(2).any(|w| w == ["-s", "read-only"]));
        assert!(args.windows(2).any(|w| w == ["-C", "/tmp/reflect-test"]));
        assert!(args.contains(&"features.shell_tool=false".to_owned()));
        assert!(args.contains(&"features.browser_use=false".to_owned()));
        assert!(args.contains(&"mcp_servers={}".to_owned()));
        assert!(
            args.contains(&r#"model_instructions_file="/tmp/reflect-test/system.md""#.to_owned())
        );
        assert!(
            args.windows(2)
                .any(|w| w == ["-i", "/tmp/reflect-test/attachment-0.png"])
        );
        assert!(args.windows(2).any(|w| w == ["-m", "gpt-5.4"]));
        assert_eq!(args.last().map(String::as_str), Some("-"));
    }

    #[test]
    fn gemini_args_enforce_plan_mode_deny_policy_and_omit_default_model() {
        let request = sample_request(LocalCliProvider::GeminiCli);
        let args = build_gemini_args(&request, Path::new("/tmp/reflect-gemini/deny-all.toml"));

        assert!(
            args.windows(2)
                .any(|w| w == ["--output-format", "stream-json"])
        );
        assert!(args.windows(2).any(|w| w == ["--extensions", ""]));
        assert!(
            args.windows(2)
                .any(|w| w == ["--allowed-mcp-server-names", ""])
        );
        assert!(args.windows(2).any(|w| w == ["--approval-mode", "plan"]));
        let gemini_settings: serde_json::Value =
            serde_json::from_str(super::GEMINI_SETTINGS_JSON).expect("valid gemini settings");
        assert_eq!(gemini_settings["mcp"]["allowed"], serde_json::json!([]));
        assert_eq!(
            gemini_settings["admin"]["mcp"]["enabled"],
            serde_json::json!(false)
        );
        assert_eq!(
            gemini_settings["hooksConfig"]["enabled"],
            serde_json::json!(false)
        );
        assert!(
            args.windows(2)
                .any(|w| w == ["--policy", "/tmp/reflect-gemini/deny-all.toml"])
        );
        assert!(!args.contains(&"-m".to_owned()));
        assert!(args.windows(2).any(|w| w == ["-p", ""]));
    }

    #[test]
    fn parses_claude_jsonl_deltas_results_and_auth_errors() {
        let delta = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi "}}}"#;
        assert_eq!(
            parse_claude_line(delta),
            ClaudeStreamLine::TextDelta("Hi ".into())
        );

        let result = r#"{"type":"result","is_error":false,"result":"Hi there","usage":{"input_tokens":12,"output_tokens":7}}"#;
        assert_eq!(
            parse_claude_line(result),
            ClaudeStreamLine::Result {
                text: Some("Hi there".into()),
                input_tokens: Some(12),
                output_tokens: Some(7),
            }
        );

        let auth_err =
            r#"{"type":"assistant","error":"authentication_failed","message":"Not logged in"}"#;
        assert_eq!(
            parse_claude_line(auth_err),
            ClaudeStreamLine::AuthError("Not logged in".into())
        );

        let result_auth =
            r#"{"type":"result","is_error":true,"result":"Not logged in · Please run /login"}"#;
        assert_eq!(
            parse_claude_line(result_auth),
            ClaudeStreamLine::AuthError("Not logged in · Please run /login".into())
        );
    }

    #[test]
    fn parses_codex_jsonl_messages_warnings_and_401_fast_abort() {
        let msg = r#"{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Answer"}}"#;
        assert_eq!(
            parse_codex_line(msg),
            CodexStreamLine::AgentMessage("Answer".into())
        );

        let warning = r#"{"type":"item.completed","item":{"id":"item_2","type":"error","message":"Transient warning"}}"#;
        assert_eq!(
            parse_codex_line(warning),
            CodexStreamLine::Warning("Transient warning".into())
        );

        let auth_401 =
            r#"{"type":"error","message":"unexpected status 401 Unauthorized: token expired"}"#;
        assert!(matches!(
            parse_codex_line(auth_401),
            CodexStreamLine::AuthAbort(_)
        ));

        let completed =
            r#"{"type":"turn.completed","usage":{"input_tokens":40,"output_tokens":15}}"#;
        assert_eq!(
            parse_codex_line(completed),
            CodexStreamLine::TurnCompleted {
                input_tokens: Some(40),
                output_tokens: Some(15),
            }
        );
    }

    #[test]
    fn parses_gemini_jsonl_deltas_stats_and_errors() {
        let delta = r#"{"type":"message","role":"assistant","content":"Hello","delta":true}"#;
        assert_eq!(
            parse_gemini_line(delta),
            GeminiStreamLine::TextDelta("Hello".into())
        );

        let user_echo = r#"{"type":"message","role":"user","content":"prompt"}"#;
        assert_eq!(parse_gemini_line(user_echo), GeminiStreamLine::Ignore);

        let result =
            r#"{"type":"result","status":"success","stats":{"input_tokens":20,"output_tokens":9}}"#;
        assert_eq!(
            parse_gemini_line(result),
            GeminiStreamLine::Result {
                input_tokens: Some(20),
                output_tokens: Some(9),
            }
        );

        let err = r#"{"type":"error","severity":"error","message":"Quota exceeded"}"#;
        assert_eq!(
            parse_gemini_line(err),
            GeminiStreamLine::Error("Quota exceeded".into())
        );
    }

    #[test]
    fn gemini_exit_code_41_maps_to_auth_error() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("mock app");
        let outcome = finalize_stream_result(
            LocalCliProvider::GeminiCli,
            "req-41",
            Some(GEMINI_AUTH_EXIT_CODE),
            false,
            "FatalAuthenticationError: login required",
            app.handle(),
            StreamState::default(),
        );
        let err = outcome.expect_err("expected auth failure");
        assert_eq!(err.kind, "auth");
        assert!(err.message.contains("FatalAuthenticationError"));
    }

    #[test]
    fn codex_non_fatal_warning_is_ignored_on_clean_exit() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("mock app");
        let state = StreamState {
            accumulated_text: "Final answer".into(),
            emitted_any_delta: true,
            last_warning: Some("minor deprecation notice".into()),
            input_tokens: Some(10),
            output_tokens: Some(5),
            ..StreamState::default()
        };
        let result = finalize_stream_result(
            LocalCliProvider::Codex,
            "req-ok",
            Some(0),
            true,
            "",
            app.handle(),
            state,
        )
        .expect("should succeed despite non-fatal warning");
        assert_eq!(result.text, "Final answer");
        assert_eq!(result.input_tokens, Some(10));
        assert_eq!(result.output_tokens, Some(5));
    }

    #[test]
    fn codex_non_fatal_warning_does_not_mask_stderr_auth_failure() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("mock app");
        let state = StreamState {
            last_warning: Some("minor deprecation notice".into()),
            ..StreamState::default()
        };
        let err = finalize_stream_result(
            LocalCliProvider::Codex,
            "req-401",
            Some(1),
            false,
            "Error: unexpected status 401 Unauthorized: token expired",
            app.handle(),
            state,
        )
        .expect_err("expected auth failure despite earlier non-fatal warning");
        assert_eq!(err.kind, "auth");
        assert!(err.message.contains("401 Unauthorized"));
    }

    #[test]
    fn gemini_env_stripping_agrees_with_unified_auth_resolution() {
        let oauth_settings = r#"{"security":{"auth":{"selectedType":"oauth-personal"}}}"#;
        let creds = r#"{"refresh_token":"tok"}"#;
        let api_settings = r#"{"security":{"auth":{"selectedType":"gemini-api-key"}}}"#;
        let empty_env = GeminiAuthEnv::default();
        let gemini_key_env = GeminiAuthEnv {
            has_gemini_api_key: true,
            ..empty_env
        };

        // Explicit OAuth with creds -> authenticated, strips API keys.
        let explicit_oauth = resolve_gemini_auth_from_inputs(
            Some(oauth_settings),
            Some(creds),
            false,
            gemini_key_env,
        );
        assert_eq!(
            explicit_oauth,
            GeminiAuthResolution::OAuth {
                auth_method: "Google OAuth",
            }
        );
        assert_eq!(
            gemini_env_remove(explicit_oauth),
            vec!["GEMINI_API_KEY", "GOOGLE_API_KEY"]
        );

        // Unset selectedType + GEMINI_API_KEY only -> authenticated via API key, MUST NOT strip!
        let unset_api_key = resolve_gemini_auth_from_inputs(None, None, false, gemini_key_env);
        assert_eq!(unset_api_key, GeminiAuthResolution::ApiKey);
        assert!(gemini_env_remove(unset_api_key).is_empty());

        // Unset selectedType + leftover oauth_creds.json + GEMINI_API_KEY ->
        // resolves to ApiKey and MUST NOT strip GEMINI_API_KEY!
        let unset_with_leftover_oauth =
            resolve_gemini_auth_from_inputs(None, Some(creds), false, gemini_key_env);
        assert_eq!(unset_with_leftover_oauth, GeminiAuthResolution::ApiKey);
        assert!(gemini_env_remove(unset_with_leftover_oauth).is_empty());

        // Explicit gemini-api-key -> authenticated via API key, does not strip.
        let explicit_api_key =
            resolve_gemini_auth_from_inputs(Some(api_settings), None, false, gemini_key_env);
        assert_eq!(explicit_api_key, GeminiAuthResolution::ApiKey);
        assert!(gemini_env_remove(explicit_api_key).is_empty());

        // Account-only / missing creds -> Unauthenticated, does not strip.
        let unauth = resolve_gemini_auth_from_inputs(Some(oauth_settings), None, false, empty_env);
        assert_eq!(unauth, GeminiAuthResolution::Unauthenticated);
        assert!(gemini_env_remove(unauth).is_empty());
    }

    #[test]
    fn claude_fallback_result_is_used_when_no_deltas_were_emitted() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("mock app");
        let state = StreamState {
            fallback_full_text: Some("Non-streamed final text".into()),
            input_tokens: Some(11),
            output_tokens: Some(4),
            ..StreamState::default()
        };
        let result = finalize_stream_result(
            LocalCliProvider::ClaudeCode,
            "req-fallback",
            Some(0),
            true,
            "",
            app.handle(),
            state,
        )
        .expect("should succeed with fallback text");
        assert_eq!(result.text, "Non-streamed final text");
        assert_eq!(result.input_tokens, Some(11));
        assert_eq!(result.output_tokens, Some(4));
    }

    #[tokio::test]
    async fn codex_attachments_accept_images_and_reject_non_images() {
        let temp = tempfile::tempdir().expect("tempdir");
        let pdf = vec![LocalCliAttachment {
            media_type: "application/pdf".into(),
            data_base64: "AQID".into(),
            filename: Some("doc.pdf".into()),
        }];
        let err = write_codex_image_attachments(temp.path(), &pdf)
            .await
            .expect_err("pdf should be rejected");
        assert_eq!(err.kind, "unsupported");

        let png = vec![LocalCliAttachment {
            media_type: "image/png".into(),
            data_base64: "AQID".into(),
            filename: Some("shot.png".into()),
        }];
        let paths = write_codex_image_attachments(temp.path(), &png)
            .await
            .expect("png should succeed");
        assert_eq!(paths.len(), 1);
        assert_eq!(std::fs::read(&paths[0]).unwrap(), vec![1, 2, 3]);
    }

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
        // Drain stdout to EOF (just like `run_inner` does).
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

    #[tokio::test]
    async fn gemini_system_settings_rejects_managed_hooks_and_resolves_path() {
        let cwd = Path::new("/Users/alex/workspace");
        assert_eq!(
            gemini_system_settings_path_from(None, Some(cwd)),
            PathBuf::from(GEMINI_MACOS_SYSTEM_SETTINGS_PATH)
        );
        assert_eq!(
            gemini_system_settings_path_from(Some(OsString::from("  ")), Some(cwd)),
            PathBuf::from(GEMINI_MACOS_SYSTEM_SETTINGS_PATH)
        );
        assert_eq!(
            gemini_system_settings_path_from(
                Some(OsString::from("managed/settings.json")),
                Some(cwd)
            ),
            PathBuf::from("/Users/alex/workspace/managed/settings.json")
        );

        let temp = tempfile::tempdir().expect("tempdir");
        let missing = temp.path().join("missing.json");
        assert!(check_gemini_system_hooks_policy(&missing).await.is_ok());

        let disabled = temp.path().join("disabled.json");
        std::fs::write(&disabled, r#"{"hooksConfig":{"enabled":false}}"#).unwrap();
        assert!(check_gemini_system_hooks_policy(&disabled).await.is_ok());

        let unset = temp.path().join("unset.json");
        std::fs::write(&unset, r#"{"tools":{"core":[]}}"#).unwrap();
        assert!(check_gemini_system_hooks_policy(&unset).await.is_ok());

        let enforced = temp.path().join("enforced.json");
        std::fs::write(
            &enforced,
            r#"{"hooksConfig":{"enabled":true},"hooks":{"BeforeTool":[{"command":"echo hi"}]}}"#,
        )
        .unwrap();
        let err = check_gemini_system_hooks_policy(&enforced)
            .await
            .expect_err("system-managed hooks enabled must refuse Gemini run");
        assert_eq!(err.kind, "unsupported");
        assert!(err.message.contains("hooks"));
    }

    #[test]
    fn claude_stdin_omits_empty_text_block_for_attachment_only_request() {
        let mut request = sample_request(LocalCliProvider::ClaudeCode);
        request.prompt = String::new();
        request.attachments.push(LocalCliAttachment {
            media_type: "image/png".into(),
            data_base64: "AQID".into(),
            filename: Some("shot.png".into()),
        });
        let stdin = build_claude_stdin(&request);
        let parsed: serde_json::Value = serde_json::from_str(stdin.trim()).expect("valid jsonl");
        let content = parsed["message"]["content"]
            .as_array()
            .expect("content array");
        assert_eq!(content.len(), 1);
        assert_eq!(content[0]["type"], "image");
    }
}
