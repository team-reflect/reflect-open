//! Claude Code local CLI detection, capability caching, invocation building,
//! and JSONL stream parsing on macOS.
//!
//! Detection runs `claude auth status` (without `--bare`, stripping
//! `ANTHROPIC_API_KEY`) and caches `claude --help` capability flags keyed by
//! `(binary_path, mtime)`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use reflect_types::{LocalCliProvider, LocalCliRunRequest, LocalCliStatus};
use serde_json::{Value, json};
use tauri::AppHandle;

use super::detect::{PROBE_TIMEOUT, new_probe_command, not_installed, run_probe_with_timeout};
use super::path::find_binary;
use super::runner::{
    PreparedInvocation, RunFailure, StreamState, json_u32, looks_like_auth_error,
    non_empty_trimmed, normalized_model,
};

pub(super) const BINARY_NAME: &str = "claude";

/// Capability flags supported by a specific `claude` binary, probed once via
/// `claude --help` and cached per `(binary_path, mtime)`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct ClaudeCapabilities {
    safe_mode: bool,
    permission_prompts: bool,
    setting_sources: bool,
}

type CapabilitiesCacheKey = (PathBuf, Option<SystemTime>);

static CAPABILITIES_CACHE: OnceLock<Mutex<HashMap<CapabilitiesCacheKey, ClaudeCapabilities>>> =
    OnceLock::new();

fn capabilities_cache() -> &'static Mutex<HashMap<CapabilitiesCacheKey, ClaudeCapabilities>> {
    CAPABILITIES_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn capabilities_cache_key(binary: &Path) -> CapabilitiesCacheKey {
    let modified = std::fs::metadata(binary)
        .and_then(|meta| meta.modified())
        .ok();
    (binary.to_path_buf(), modified)
}

pub(super) fn clear_capabilities_cache() {
    if let Ok(mut guard) = capabilities_cache().lock() {
        guard.clear();
    }
}

/// Returns cached `claude --help` capability flags for `binary`, probing if
/// not yet cached or if the binary's modification time changed.
///
/// Failed or empty probes are never cached so a transient error or timeout
/// cannot poison later invocations.
async fn capabilities(binary: &Path, resolved_path: &str) -> ClaudeCapabilities {
    let key = capabilities_cache_key(binary);
    if let Ok(guard) = capabilities_cache().lock()
        && let Some(&caps) = guard.get(&key)
    {
        return caps;
    }

    let mut command = new_probe_command(binary, Some(resolved_path));
    command.arg("--help");

    match run_probe_with_timeout(command, PROBE_TIMEOUT).await {
        Some(output) if output.status.success() && !output.stdout.is_empty() => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            let caps = parse_help_capabilities(&combined);
            if let Ok(mut guard) = capabilities_cache().lock() {
                guard.retain(|(cached_path, _), _| cached_path != binary);
                guard.insert(key, caps);
            }
            caps
        }
        _ => ClaudeCapabilities::default(),
    }
}

pub(super) async fn detect(resolved_path: &str) -> LocalCliStatus {
    let Some(binary) = find_binary(BINARY_NAME, resolved_path) else {
        return not_installed(LocalCliProvider::ClaudeCode);
    };

    let mut command = new_probe_command(&binary, Some(resolved_path));
    command
        .args(["auth", "status"])
        .env_remove("ANTHROPIC_API_KEY");

    let (output, _caps) = tokio::join!(
        run_probe_with_timeout(command, PROBE_TIMEOUT),
        capabilities(&binary, resolved_path),
    );

    let (authenticated, auth_method, subscription_label) = match output {
        Some(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            parse_auth_status(&stdout)
        }
        None => (false, None, None),
    };

    LocalCliStatus {
        provider: LocalCliProvider::ClaudeCode,
        installed: true,
        authenticated,
        binary_path: Some(binary.to_string_lossy().into_owned()),
        auth_method,
        subscription_label,
        models: Vec::new(),
    }
}

fn parse_help_capabilities(help_text: &str) -> ClaudeCapabilities {
    ClaudeCapabilities {
        safe_mode: help_text.contains("--safe-mode"),
        permission_prompts: help_text.contains("--permission-prompts"),
        setting_sources: help_text.contains("--setting-sources"),
    }
}

fn parse_auth_status(stdout: &str) -> (bool, Option<String>, Option<String>) {
    let parsed = serde_json::from_str::<Value>(stdout.trim()).or_else(|_| {
        let start = stdout.find('{').ok_or(())?;
        let end = stdout.rfind('}').ok_or(())?;
        if end < start {
            return Err(());
        }
        serde_json::from_str::<Value>(&stdout[start..=end]).map_err(|_| ())
    });

    let Ok(payload) = parsed else {
        return (false, None, None);
    };

    let logged_in = payload
        .get("loggedIn")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !logged_in {
        return (false, None, None);
    }

    let auth_method =
        non_empty_trimmed(payload.get("authMethod").and_then(Value::as_str)).map(|method| {
            match method {
                "api_key" | "apiKey" => "API key".to_owned(),
                other => other.to_owned(),
            }
        });

    let subscription_label =
        non_empty_trimmed(payload.get("subscriptionType").and_then(Value::as_str))
            .map(format_subscription);

    (true, auth_method, subscription_label)
}

fn format_subscription(raw: &str) -> String {
    match raw.to_ascii_lowercase().as_str() {
        "max" => "Claude Max".to_owned(),
        "pro" => "Claude Pro".to_owned(),
        "team" => "Claude Team".to_owned(),
        "enterprise" => "Claude Enterprise".to_owned(),
        _ => raw.to_owned(),
    }
}

pub(super) async fn prepare_invocation(
    request: &LocalCliRunRequest,
    binary: &Path,
    resolved_path: &str,
) -> PreparedInvocation {
    let caps = capabilities(binary, resolved_path).await;
    PreparedInvocation {
        args: build_args(request, caps),
        stdin_payload: build_stdin(request),
        env_remove: vec!["ANTHROPIC_API_KEY"],
        env_set: Vec::new(),
    }
}

fn build_args(request: &LocalCliRunRequest, caps: ClaudeCapabilities) -> Vec<String> {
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

    if let Some(system) = non_empty_trimmed(request.system_prompt.as_deref()) {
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
fn build_stdin(request: &LocalCliRunRequest) -> String {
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

#[derive(Debug, PartialEq, Eq)]
enum ClaudeStreamLine {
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

fn parse_line(line: &str) -> ClaudeStreamLine {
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
                if looks_like_auth_error(&message) {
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
            if looks_like_auth_error(&message) {
                ClaudeStreamLine::AuthError(message)
            } else {
                ClaudeStreamLine::FatalError(message)
            }
        }
        _ => ClaudeStreamLine::Ignore,
    }
}

pub(super) fn handle_stdout_line<R: tauri::Runtime>(
    request_id: &str,
    trimmed_line: &str,
    app: &AppHandle<R>,
    state: &mut StreamState,
) -> Option<RunFailure> {
    match parse_line(trimmed_line) {
        ClaudeStreamLine::TextDelta(delta) => state.push_delta(app, request_id, delta),
        ClaudeStreamLine::Usage {
            input_tokens,
            output_tokens,
        } => state.merge_usage(input_tokens, output_tokens),
        ClaudeStreamLine::Result {
            text,
            input_tokens,
            output_tokens,
        } => {
            if let Some(text) = text {
                state.set_fallback_text(text);
            }
            state.merge_usage(input_tokens, output_tokens);
        }
        ClaudeStreamLine::AuthError(message) => {
            return Some(RunFailure::new("auth", message));
        }
        ClaudeStreamLine::FatalError(message) => {
            state.record_terminal_error(RunFailure::new("process", message));
        }
        ClaudeStreamLine::Ignore => {}
    }
    None
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::time::{Duration, SystemTime};

    use reflect_types::{LocalCliAttachment, LocalCliProvider};

    use super::{
        ClaudeCapabilities, ClaudeStreamLine, build_args, build_stdin, capabilities,
        clear_capabilities_cache, parse_auth_status, parse_help_capabilities, parse_line,
    };
    use crate::local_cli::runner::test_support::{mock_app, sample_request};
    use crate::local_cli::runner::{StreamState, finalize_stream_result};

    #[test]
    fn parses_claude_auth_status_json() {
        let json = r#"{
            "loggedIn": true,
            "authMethod": "claude.ai",
            "subscriptionType": "max"
        }"#;
        assert_eq!(
            parse_auth_status(json),
            (
                true,
                Some("claude.ai".to_owned()),
                Some("Claude Max".to_owned())
            )
        );

        let logged_out = r#"{"loggedIn": false, "authMethod": "none"}"#;
        assert_eq!(parse_auth_status(logged_out), (false, None, None));

        let pro = r#"{"loggedIn": true, "authMethod": "claude.ai", "subscriptionType": "pro"}"#;
        assert_eq!(
            parse_auth_status(pro),
            (
                true,
                Some("claude.ai".to_owned()),
                Some("Claude Pro".to_owned())
            )
        );
    }

    #[test]
    fn parses_claude_help_capabilities() {
        let modern = "  --safe-mode\n  --permission-prompts <target>\n  --setting-sources <list>";
        assert_eq!(
            parse_help_capabilities(modern),
            ClaudeCapabilities {
                safe_mode: true,
                permission_prompts: true,
                setting_sources: true,
            }
        );

        let older = "  --setting-sources <list>\n  --tools <tools>";
        assert_eq!(
            parse_help_capabilities(older),
            ClaudeCapabilities {
                safe_mode: false,
                permission_prompts: false,
                setting_sources: true,
            }
        );
    }

    #[tokio::test]
    async fn claude_capabilities_does_not_cache_failures_and_invalidates_on_mtime_change() {
        let temp = tempfile::tempdir().expect("tempdir");
        let binary = temp.path().join("claude");
        let counter_file = temp.path().join("invocations");

        // 1. Failed probe (non-zero exit) must NOT be cached.
        std::fs::write(&binary, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();

        let failed = capabilities(&binary, "/usr/bin:/bin").await;
        assert_eq!(failed, ClaudeCapabilities::default());

        // 2. Replace binary with a working probe (same path, bumped mtime) -> must re-probe and cache.
        let script_v1 = format!(
            "#!/bin/sh\necho x >> \"{}\"\necho \"--setting-sources\"\n",
            counter_file.display()
        );
        std::fs::write(&binary, script_v1).unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
        let file = std::fs::File::options().write(true).open(&binary).unwrap();
        file.set_modified(SystemTime::now() + Duration::from_secs(10))
            .unwrap();
        drop(file);

        let caps_v1 = capabilities(&binary, "/usr/bin:/bin").await;
        assert_eq!(
            caps_v1,
            ClaudeCapabilities {
                safe_mode: false,
                permission_prompts: false,
                setting_sources: true,
            }
        );

        // Second call with unchanged mtime hits cache (counter stays at 1 line).
        let caps_v1_cached = capabilities(&binary, "/usr/bin:/bin").await;
        assert_eq!(caps_v1_cached, caps_v1);
        assert_eq!(
            std::fs::read_to_string(&counter_file)
                .unwrap()
                .lines()
                .count(),
            1
        );

        // 3. Upgrade binary at same path with newer mtime -> cache invalidates and re-probes.
        let script_v2 = format!(
            "#!/bin/sh\necho x >> \"{}\"\necho \"--safe-mode --permission-prompts --setting-sources\"\n",
            counter_file.display()
        );
        std::fs::write(&binary, script_v2).unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
        let file = std::fs::File::options().write(true).open(&binary).unwrap();
        file.set_modified(SystemTime::now() + Duration::from_secs(20))
            .unwrap();
        drop(file);

        let caps_v2 = capabilities(&binary, "/usr/bin:/bin").await;
        assert_eq!(
            caps_v2,
            ClaudeCapabilities {
                safe_mode: true,
                permission_prompts: true,
                setting_sources: true,
            }
        );
        assert_eq!(
            std::fs::read_to_string(&counter_file)
                .unwrap()
                .lines()
                .count(),
            2
        );

        // 4. Clearing cache (as `detect_all()` does) forces a fresh probe even at same mtime.
        clear_capabilities_cache();
        let caps_v2_refreshed = capabilities(&binary, "/usr/bin:/bin").await;
        assert_eq!(caps_v2_refreshed, caps_v2);
        assert_eq!(
            std::fs::read_to_string(&counter_file)
                .unwrap()
                .lines()
                .count(),
            3
        );
    }

    #[test]
    fn claude_args_use_safe_mode_when_supported_and_omit_default_model() {
        let request = sample_request(LocalCliProvider::ClaudeCode);
        let caps = ClaudeCapabilities {
            safe_mode: true,
            permission_prompts: true,
            setting_sources: true,
        };
        let args = build_args(&request, caps);

        assert!(args.contains(&"--safe-mode".to_owned()));
        assert!(
            args.windows(2)
                .any(|window| window == ["--permission-prompts", "none"])
        );
        assert!(args.windows(2).any(|window| window == ["--tools", ""]));
        assert!(args.contains(&"--strict-mcp-config".to_owned()));
        assert!(args.contains(&"--disable-slash-commands".to_owned()));
        assert!(args.contains(&"--no-session-persistence".to_owned()));
        assert!(
            args.windows(2)
                .any(|window| window == ["--permission-mode", "dontAsk"])
        );
        assert!(
            args.windows(2)
                .any(|window| window == ["--system-prompt", "You are concise."])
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
        let args = build_args(&request, caps);

        assert!(!args.contains(&"--safe-mode".to_owned()));
        assert!(
            args.windows(2)
                .any(|window| window == ["--setting-sources", ""])
        );
        assert!(
            args.windows(2)
                .any(|window| window == ["--model", "claude-sonnet-4-5"])
        );
        assert!(
            args.windows(2)
                .any(|window| window == ["--input-format", "stream-json"])
        );

        let stdin = build_stdin(&request);
        let parsed: serde_json::Value = serde_json::from_str(stdin.trim()).expect("valid jsonl");
        assert_eq!(parsed["type"], "user");
        assert_eq!(parsed["message"]["content"][0]["type"], "image");
        assert_eq!(parsed["message"]["content"][0]["source"]["data"], "AQID");
        assert_eq!(parsed["message"]["content"][1]["type"], "text");
        assert_eq!(parsed["message"]["content"][1]["text"], "Hello world");
    }

    #[test]
    fn parses_claude_jsonl_deltas_results_and_auth_errors() {
        let delta = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi "}}}"#;
        assert_eq!(parse_line(delta), ClaudeStreamLine::TextDelta("Hi ".into()));

        let result = r#"{"type":"result","is_error":false,"result":"Hi there","usage":{"input_tokens":12,"output_tokens":7}}"#;
        assert_eq!(
            parse_line(result),
            ClaudeStreamLine::Result {
                text: Some("Hi there".into()),
                input_tokens: Some(12),
                output_tokens: Some(7),
            }
        );

        let auth_err =
            r#"{"type":"assistant","error":"authentication_failed","message":"Not logged in"}"#;
        assert_eq!(
            parse_line(auth_err),
            ClaudeStreamLine::AuthError("Not logged in".into())
        );

        let result_auth =
            r#"{"type":"result","is_error":true,"result":"Not logged in · Please run /login"}"#;
        assert_eq!(
            parse_line(result_auth),
            ClaudeStreamLine::AuthError("Not logged in · Please run /login".into())
        );
    }

    #[test]
    fn claude_fallback_result_is_used_when_no_deltas_were_emitted() {
        let app = mock_app();
        let mut state = StreamState::default();
        state.set_fallback_text("Non-streamed final text".into());
        state.merge_usage(Some(11), Some(4));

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

    #[test]
    fn claude_stdin_omits_empty_text_block_for_attachment_only_request() {
        let mut request = sample_request(LocalCliProvider::ClaudeCode);
        request.prompt = String::new();
        request.attachments.push(LocalCliAttachment {
            media_type: "image/png".into(),
            data_base64: "AQID".into(),
            filename: Some("shot.png".into()),
        });
        let stdin = build_stdin(&request);
        let parsed: serde_json::Value = serde_json::from_str(stdin.trim()).expect("valid jsonl");
        let content = parsed["message"]["content"]
            .as_array()
            .expect("content array");
        assert_eq!(content.len(), 1);
        assert_eq!(content[0]["type"], "image");
    }
}
