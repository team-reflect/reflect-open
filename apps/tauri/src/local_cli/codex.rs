//! OpenAI Codex local CLI detection, model cache parsing, isolated invocation
//! building, and JSONL stream parsing on macOS.
//!
//! Detection runs `codex login status` (stripping `OPENAI_API_KEY`), reads
//! stderr/stdout, and inspects `~/.codex/models_cache.json`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use base64::Engine;
use reflect_types::{LocalCliAttachment, LocalCliProvider, LocalCliRunRequest, LocalCliStatus};
use serde_json::Value;
use tauri::AppHandle;

use super::detect::{PROBE_TIMEOUT, new_probe_command, not_installed, run_probe_with_timeout};
use super::path::find_binary;
use super::runner::{
    PreparedInvocation, RunFailure, StreamState, json_u32, looks_like_auth_error, normalized_model,
    write_optional_system_prompt,
};

pub(super) const BINARY_NAME: &str = "codex";

pub(super) async fn detect(resolved_path: &str) -> LocalCliStatus {
    let Some(binary) = find_binary(BINARY_NAME, resolved_path) else {
        return not_installed(LocalCliProvider::Codex);
    };

    let mut command = new_probe_command(&binary, Some(resolved_path));
    command
        .args(["login", "status"])
        .env_remove("OPENAI_API_KEY");

    let output = run_probe_with_timeout(command, PROBE_TIMEOUT).await;
    let (authenticated, auth_method, subscription_label) = match output {
        Some(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            parse_login_status(output.status.success(), &stdout, &stderr)
        }
        None => (false, None, None),
    };

    let models = read_models_cache().await;

    LocalCliStatus {
        provider: LocalCliProvider::Codex,
        installed: true,
        authenticated,
        binary_path: Some(binary.to_string_lossy().into_owned()),
        auth_method,
        subscription_label,
        models,
    }
}

/// Parses exit status and stderr/stdout from `codex login status`.
/// Codex writes `"Logged in using ChatGPT"` to stderr while leaving stdout empty.
fn parse_login_status(
    exit_success: bool,
    stdout: &str,
    stderr: &str,
) -> (bool, Option<String>, Option<String>) {
    if !exit_success {
        return (false, None, None);
    }
    let text = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };
    let lower = text.to_ascii_lowercase();
    if lower.contains("not logged in") || !lower.contains("logged in") {
        return (false, None, None);
    }

    if lower.contains("chatgpt") {
        return (true, Some("ChatGPT".to_owned()), Some("ChatGPT".to_owned()));
    }
    if lower.contains("api key") {
        return (true, Some("API key".to_owned()), None);
    }
    if let Some(pos) = lower.find("logged in using ") {
        let method = text[pos + "logged in using ".len()..]
            .lines()
            .next()
            .unwrap_or("")
            .trim();
        if !method.is_empty() {
            return (true, Some(method.to_owned()), None);
        }
    }
    (true, Some("Codex".to_owned()), None)
}

async fn read_models_cache() -> Vec<String> {
    let codex_dir = std::env::var_os("CODEX_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".codex")));
    let Some(path) = codex_dir.map(|dir| dir.join("models_cache.json")) else {
        return Vec::new();
    };
    let Ok(raw) = tokio::fs::read_to_string(path).await else {
        return Vec::new();
    };
    parse_models_cache(&raw)
}

/// Extracts ordered, deduplicated model slugs with `visibility == "list"` from
/// `~/.codex/models_cache.json`.
fn parse_models_cache(raw: &str) -> Vec<String> {
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(models) = value.get("models").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    let mut slugs = Vec::new();
    for model in models {
        let visibility = model
            .get("visibility")
            .and_then(Value::as_str)
            .unwrap_or("");
        let slug = model
            .get("slug")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if visibility == "list" && !slug.is_empty() && seen.insert(slug.to_owned()) {
            slugs.push(slug.to_owned());
        }
    }
    slugs
}

pub(super) async fn prepare_invocation(
    request: &LocalCliRunRequest,
    temp_dir: &Path,
) -> Result<PreparedInvocation, RunFailure> {
    let system_file =
        write_optional_system_prompt(temp_dir, request.system_prompt.as_deref()).await?;
    let image_paths = write_image_attachments(temp_dir, &request.attachments).await?;
    let args = build_args(request, temp_dir, system_file.as_deref(), &image_paths);
    Ok(PreparedInvocation {
        args,
        stdin_payload: request.prompt.clone(),
        env_remove: vec!["OPENAI_API_KEY"],
        env_set: Vec::new(),
    })
}

async fn write_image_attachments(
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

fn toml_basic_string(raw: &str) -> String {
    let escaped = raw.replace('\\', "\\\\").replace('"', "\\\"");
    format!("\"{escaped}\"")
}

fn build_args(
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

    if !image_paths.is_empty() {
        // `-i <FILE>...` is variadic; terminate options before the `-` stdin
        // prompt marker so clap never swallows `-` as another image path.
        args.push("--".into());
    }

    args.push("-".into());
    args
}

#[derive(Debug, PartialEq, Eq)]
enum CodexStreamLine {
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

fn parse_line(line: &str) -> CodexStreamLine {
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
                    if looks_like_auth_error(&message) {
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
            if looks_like_auth_error(&message) {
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
            if looks_like_auth_error(&message) {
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

pub(super) fn handle_stdout_line<R: tauri::Runtime>(
    request_id: &str,
    trimmed_line: &str,
    app: &AppHandle<R>,
    state: &mut StreamState,
) -> Option<RunFailure> {
    match parse_line(trimmed_line) {
        CodexStreamLine::AgentMessage(text) => state.push_paragraph(app, request_id, text),
        CodexStreamLine::TurnCompleted {
            input_tokens,
            output_tokens,
        } => state.merge_usage(input_tokens, output_tokens),
        CodexStreamLine::Warning(message) => state.record_warning(message),
        CodexStreamLine::AuthAbort(message) => {
            // Abort immediately so Codex doesn't spend ~15s retrying 401s.
            return Some(RunFailure::new("auth", message));
        }
        CodexStreamLine::TurnFailed(message) => {
            let kind = if looks_like_auth_error(&message) {
                "auth"
            } else {
                "process"
            };
            return Some(RunFailure::new(kind, message));
        }
        CodexStreamLine::Ignore => {}
    }
    None
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use reflect_types::{LocalCliAttachment, LocalCliProvider};

    use super::{
        CodexStreamLine, build_args, parse_line, parse_login_status, parse_models_cache,
        write_image_attachments,
    };
    use crate::local_cli::runner::test_support::{mock_app, sample_request};
    use crate::local_cli::runner::{StreamState, finalize_stream_result};

    #[test]
    fn parses_codex_login_status_from_stderr() {
        assert_eq!(
            parse_login_status(true, "", "Logged in using ChatGPT\n"),
            (true, Some("ChatGPT".to_owned()), Some("ChatGPT".to_owned()))
        );
        assert_eq!(
            parse_login_status(true, "", "Logged in using an API key\n"),
            (true, Some("API key".to_owned()), None)
        );
        assert_eq!(
            parse_login_status(false, "", "Not logged in\n"),
            (false, None, None)
        );
        assert_eq!(
            parse_login_status(true, "", "Not logged in\n"),
            (false, None, None)
        );
    }

    #[test]
    fn parses_codex_models_cache_filtering_visibility_list() {
        let raw = r#"{
            "models": [
                {"slug": "gpt-5.4", "visibility": "list"},
                {"slug": "gpt-5-hidden", "visibility": "hide"},
                {"slug": "gpt-5.4-mini", "visibility": "list"},
                {"slug": "gpt-5.4", "visibility": "list"},
                {"slug": "", "visibility": "list"}
            ]
        }"#;
        assert_eq!(
            parse_models_cache(raw),
            vec!["gpt-5.4".to_owned(), "gpt-5.4-mini".to_owned()]
        );
    }

    #[test]
    fn codex_args_enforce_zero_tool_isolation_and_handle_model_and_images() {
        let mut request = sample_request(LocalCliProvider::Codex);
        request.model = Some("gpt-5.4".into());
        let args = build_args(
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
        assert!(args.windows(2).any(|window| window == ["-s", "read-only"]));
        assert!(
            args.windows(2)
                .any(|window| window == ["-C", "/tmp/reflect-test"])
        );
        assert!(args.contains(&"features.shell_tool=false".to_owned()));
        assert!(args.contains(&"features.browser_use=false".to_owned()));
        assert!(args.contains(&"mcp_servers={}".to_owned()));
        assert!(
            args.contains(&r#"model_instructions_file="/tmp/reflect-test/system.md""#.to_owned())
        );
        assert!(
            args.windows(2)
                .any(|window| window == ["-i", "/tmp/reflect-test/attachment-0.png"])
        );
        assert!(args.windows(2).any(|window| window == ["-m", "gpt-5.4"]));
        assert_eq!(args.last().map(String::as_str), Some("-"));
    }

    #[test]
    fn codex_args_terminate_variadic_image_flag_without_model_and_omit_separator_without_images() {
        let mut request_no_model = sample_request(LocalCliProvider::Codex);
        request_no_model.model = None;
        let args_with_image = build_args(
            &request_no_model,
            Path::new("/tmp/reflect-test"),
            None,
            &[PathBuf::from("/tmp/reflect-test/attachment-0.png")],
        );
        assert!(!args_with_image.contains(&"-m".to_owned()));
        assert_eq!(&args_with_image[args_with_image.len() - 2..], ["--", "-"]);
        assert!(
            args_with_image.windows(4).any(|window| {
                window == ["-i", "/tmp/reflect-test/attachment-0.png", "--", "-"]
            })
        );

        let mut request_default_model = sample_request(LocalCliProvider::Codex);
        request_default_model.model = Some("default".into());
        let args_default_model = build_args(
            &request_default_model,
            Path::new("/tmp/reflect-test"),
            None,
            &[PathBuf::from("/tmp/reflect-test/attachment-0.png")],
        );
        assert!(!args_default_model.contains(&"-m".to_owned()));
        assert_eq!(
            &args_default_model[args_default_model.len() - 2..],
            ["--", "-"]
        );

        let args_no_images =
            build_args(&request_no_model, Path::new("/tmp/reflect-test"), None, &[]);
        assert!(!args_no_images.contains(&"--".to_owned()));
        assert_eq!(args_no_images.last().map(String::as_str), Some("-"));
    }

    #[test]
    fn parses_codex_jsonl_messages_warnings_and_401_fast_abort() {
        let msg = r#"{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Answer"}}"#;
        assert_eq!(
            parse_line(msg),
            CodexStreamLine::AgentMessage("Answer".into())
        );

        let warning = r#"{"type":"item.completed","item":{"id":"item_2","type":"error","message":"Transient warning"}}"#;
        assert_eq!(
            parse_line(warning),
            CodexStreamLine::Warning("Transient warning".into())
        );

        let auth_401 =
            r#"{"type":"error","message":"unexpected status 401 Unauthorized: token expired"}"#;
        assert!(matches!(
            parse_line(auth_401),
            CodexStreamLine::AuthAbort(_)
        ));

        let completed =
            r#"{"type":"turn.completed","usage":{"input_tokens":40,"output_tokens":15}}"#;
        assert_eq!(
            parse_line(completed),
            CodexStreamLine::TurnCompleted {
                input_tokens: Some(40),
                output_tokens: Some(15),
            }
        );
    }

    #[test]
    fn codex_non_fatal_warning_is_ignored_on_clean_exit() {
        let app = mock_app();
        let mut state = StreamState::default();
        state.push_delta(app.handle(), "req-ok", "Final answer".into());
        state.record_warning("minor deprecation notice".into());
        state.merge_usage(Some(10), Some(5));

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
        let app = mock_app();
        let mut state = StreamState::default();
        state.record_warning("minor deprecation notice".into());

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

    #[tokio::test]
    async fn codex_attachments_accept_images_and_reject_non_images() {
        let temp = tempfile::tempdir().expect("tempdir");
        let pdf = vec![LocalCliAttachment {
            media_type: "application/pdf".into(),
            data_base64: "AQID".into(),
            filename: Some("doc.pdf".into()),
        }];
        let err = write_image_attachments(temp.path(), &pdf)
            .await
            .expect_err("pdf should be rejected");
        assert_eq!(err.kind, "unsupported");

        let png = vec![LocalCliAttachment {
            media_type: "image/png".into(),
            data_base64: "AQID".into(),
            filename: Some("shot.png".into()),
        }];
        let paths = write_image_attachments(temp.path(), &png)
            .await
            .expect("png should succeed");
        assert_eq!(paths.len(), 1);
        assert_eq!(std::fs::read(&paths[0]).unwrap(), vec![1, 2, 3]);
    }
}
