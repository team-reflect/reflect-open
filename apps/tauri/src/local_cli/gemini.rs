//! Gemini CLI local detection, auth resolution, sandboxing policy checks,
//! invocation building, and JSONL stream parsing on macOS.
//!
//! Detection inspects `~/.gemini/settings.json` plus credential presence (never
//! returning or logging token values) in <5ms, sharing one auth-resolution path
//! with invocation preparation so detection and API-key stripping always agree.

use std::ffi::OsString;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use reflect_types::{LocalCliProvider, LocalCliRunRequest, LocalCliStatus};
use serde_json::Value;
use tauri::AppHandle;

use super::detect::{new_probe_command, not_installed, run_probe_with_timeout};
use super::path::{find_binary, resolve_path_override};
use super::runner::{
    PreparedInvocation, RunFailure, StreamState, first_non_empty, json_u32, looks_like_auth_error,
    non_empty_trimmed, normalized_model, write_optional_system_prompt,
};

pub(super) const BINARY_NAME: &str = "gemini";

const KEYCHAIN_CHECK_TIMEOUT: Duration = Duration::from_secs(2);
const AUTH_EXIT_CODE: i32 = 41;
const MACOS_SYSTEM_SETTINGS_PATH: &str = "/Library/Application Support/GeminiCli/settings.json";
const DENY_ALL_POLICY: &str = "[[rule]]\ntoolName = \"*\"\ndecision = \"deny\"\npriority = 100\n";
const SETTINGS_JSON: &str = r#"{"tools":{"core":[]},"mcp":{"allowed":[]},"admin":{"mcp":{"enabled":false}},"hooksConfig":{"enabled":false}}"#;

/// Unified Gemini CLI authentication resolution shared by detection and
/// execution so both always agree on auth status and API-key stripping.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GeminiAuthResolution {
    OAuth { auth_method: &'static str },
    ApiKey,
    VertexAi,
    GoogleCloud,
    Unauthenticated,
}

impl GeminiAuthResolution {
    /// Returns true only when Gemini should authenticate via OAuth and strip
    /// ambient `GEMINI_API_KEY` / `GOOGLE_API_KEY` environment variables.
    fn should_strip_api_keys(self) -> bool {
        matches!(self, Self::OAuth { .. })
    }

    /// Maps the resolved auth mode into `(authenticated, auth_method, subscription_label)`
    /// for `LocalCliStatus`.
    fn detection_fields(self) -> (bool, Option<String>, Option<String>) {
        match self {
            Self::OAuth { auth_method } => (
                true,
                Some(auth_method.to_owned()),
                Some("Google".to_owned()),
            ),
            Self::ApiKey => (true, Some("API key".to_owned()), None),
            Self::VertexAi => (true, Some("Vertex AI".to_owned()), None),
            Self::GoogleCloud => (true, Some("Google Cloud".to_owned()), None),
            Self::Unauthenticated => (false, None, None),
        }
    }
}

/// Environment-variable authentication inputs for Gemini CLI.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct GeminiAuthEnv {
    has_gemini_api_key: bool,
    has_google_api_key: bool,
    has_vertex_project: bool,
    has_vertex_location: bool,
}

impl GeminiAuthEnv {
    fn from_process_env() -> Self {
        Self {
            has_gemini_api_key: has_non_empty_env("GEMINI_API_KEY"),
            has_google_api_key: has_non_empty_env("GOOGLE_API_KEY"),
            has_vertex_project: has_non_empty_env("GOOGLE_CLOUD_PROJECT"),
            has_vertex_location: has_non_empty_env("GOOGLE_CLOUD_LOCATION"),
        }
    }

    fn has_vertex_auth(self) -> bool {
        self.has_google_api_key || (self.has_vertex_project && self.has_vertex_location)
    }
}

fn has_non_empty_env(name: &str) -> bool {
    std::env::var(name)
        .ok()
        .is_some_and(|value| !value.trim().is_empty())
}

/// Resolves a non-empty `GEMINI_CLI_HOME` override into an absolute path
/// against the current working directory. Returns `None` when unset or blank.
fn gemini_cli_home_override() -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok();
    resolve_path_override(std::env::var_os("GEMINI_CLI_HOME"), cwd.as_deref())
}

/// Resolves the home directory under which Gemini CLI stores `.gemini/`,
/// respecting a non-empty `GEMINI_CLI_HOME` override (resolved to an absolute
/// path when relative) and falling back to the user's home directory.
fn gemini_home_dir() -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok();
    gemini_home_dir_from(
        std::env::var_os("GEMINI_CLI_HOME"),
        cwd.as_deref(),
        dirs::home_dir(),
    )
}

fn gemini_home_dir_from(
    env_override: Option<OsString>,
    cwd: Option<&Path>,
    fallback_home: Option<PathBuf>,
) -> Option<PathBuf> {
    resolve_path_override(env_override, cwd).or(fallback_home)
}

pub(super) async fn detect(resolved_path: &str) -> LocalCliStatus {
    let Some(binary) = find_binary(BINARY_NAME, resolved_path) else {
        return not_installed(LocalCliProvider::GeminiCli);
    };

    let (authenticated, auth_method, subscription_label) = resolve_auth().await.detection_fields();

    LocalCliStatus {
        provider: LocalCliProvider::GeminiCli,
        installed: true,
        authenticated,
        binary_path: Some(binary.to_string_lossy().into_owned()),
        auth_method,
        subscription_label,
        models: Vec::new(),
    }
}

/// Resolves Gemini CLI authentication mode using one unified decision path for
/// both `detect` and `prepare_invocation`.
async fn resolve_auth() -> GeminiAuthResolution {
    let env = GeminiAuthEnv::from_process_env();
    let home = gemini_home_dir();
    resolve_auth_for_home(home.as_deref(), env, check_keychain_exists).await
}

async fn resolve_auth_for_home<F, Fut>(
    gemini_home: Option<&Path>,
    env: GeminiAuthEnv,
    check_keychain: F,
) -> GeminiAuthResolution
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = bool>,
{
    let gemini_dir = gemini_home.map(|home| home.join(".gemini"));
    let (settings_json, oauth_creds_json) = match gemini_dir {
        Some(dir) => tokio::join!(
            read_optional_file(dir.join("settings.json")),
            read_optional_file(dir.join("oauth_creds.json")),
        ),
        None => (None, None),
    };

    let selected_type = settings_json
        .as_deref()
        .and_then(extract_selected_auth_type);
    let file_has_oauth = has_oauth_creds(oauth_creds_json.as_deref());
    let needs_keychain = !file_has_oauth
        && match selected_type.as_deref() {
            Some("oauth-personal" | "login-with-google") => true,
            Some(
                "gemini-api-key"
                | "api-key"
                | "vertex-ai"
                | "compute-default-credentials"
                | "cloud-shell",
            ) => false,
            _ => !env.has_gemini_api_key && !env.has_vertex_auth(),
        };
    let keychain_has_oauth = if needs_keychain {
        check_keychain().await
    } else {
        false
    };

    resolve_auth_from_inputs(
        settings_json.as_deref(),
        oauth_creds_json.as_deref(),
        keychain_has_oauth,
        env,
    )
}

/// Checks whether a `gemini-cli-oauth` generic password entry exists in macOS
/// Keychain without `-w`, so secret bytes are never read.
async fn check_keychain_exists() -> bool {
    let mut command = new_probe_command("/usr/bin/security", None);
    command
        .args(["find-generic-password", "-s", "gemini-cli-oauth"])
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    run_probe_with_timeout(command, KEYCHAIN_CHECK_TIMEOUT)
        .await
        .is_some_and(|output| output.status.success())
}

async fn read_optional_file(path: PathBuf) -> Option<String> {
    tokio::fs::read_to_string(path).await.ok()
}

fn extract_selected_auth_type(settings_json: &str) -> Option<String> {
    let value: Value = serde_json::from_str(settings_json).ok()?;
    let selected = non_empty_trimmed(
        value
            .pointer("/security/auth/selectedType")
            .or_else(|| value.pointer("/security/auth/selectedAuthType"))
            .or_else(|| value.get("selectedAuthType"))
            .and_then(Value::as_str),
    )?;
    Some(selected.to_owned())
}

fn has_oauth_creds(oauth_creds_json: Option<&str>) -> bool {
    let Some(raw) = oauth_creds_json else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return false;
    };
    let has_refresh =
        non_empty_trimmed(value.get("refresh_token").and_then(Value::as_str)).is_some();
    let has_access = non_empty_trimmed(value.get("access_token").and_then(Value::as_str)).is_some();
    has_refresh || has_access
}

/// Evaluates local Gemini CLI auth resolution without making any network call
/// or returning secret token strings.
///
/// Only actual OAuth credential evidence (`oauth_creds.json` tokens or macOS
/// Keychain `gemini-cli-oauth`) counts as OAuth authentication; account
/// metadata files such as `google_accounts.json` are not credentials.
fn resolve_auth_from_inputs(
    settings_json: Option<&str>,
    oauth_creds_json: Option<&str>,
    keychain_has_oauth: bool,
    env: GeminiAuthEnv,
) -> GeminiAuthResolution {
    let selected_type = settings_json.and_then(extract_selected_auth_type);
    let has_oauth = has_oauth_creds(oauth_creds_json) || keychain_has_oauth;

    match selected_type.as_deref() {
        Some("oauth-personal" | "login-with-google") => {
            if has_oauth {
                GeminiAuthResolution::OAuth {
                    auth_method: "Google OAuth",
                }
            } else {
                GeminiAuthResolution::Unauthenticated
            }
        }
        Some("gemini-api-key" | "api-key") => {
            if env.has_gemini_api_key {
                GeminiAuthResolution::ApiKey
            } else {
                GeminiAuthResolution::Unauthenticated
            }
        }
        Some("vertex-ai") => {
            if env.has_vertex_auth() {
                GeminiAuthResolution::VertexAi
            } else {
                GeminiAuthResolution::Unauthenticated
            }
        }
        Some("compute-default-credentials" | "cloud-shell") => GeminiAuthResolution::GoogleCloud,
        _ => {
            // When `selectedType` is unset, Gemini's headless validator selects
            // env-based API key / Vertex AI auth before falling back to OAuth.
            if env.has_gemini_api_key {
                GeminiAuthResolution::ApiKey
            } else if env.has_vertex_auth() {
                GeminiAuthResolution::VertexAi
            } else if has_oauth {
                GeminiAuthResolution::OAuth {
                    auth_method: "Google OAuth",
                }
            } else {
                GeminiAuthResolution::Unauthenticated
            }
        }
    }
}

fn system_settings_path() -> PathBuf {
    let cwd = std::env::current_dir().ok();
    system_settings_path_from(
        std::env::var_os("GEMINI_CLI_SYSTEM_SETTINGS_PATH"),
        cwd.as_deref(),
    )
}

fn system_settings_path_from(env_override: Option<OsString>, cwd: Option<&Path>) -> PathBuf {
    resolve_path_override(env_override, cwd)
        .unwrap_or_else(|| PathBuf::from(MACOS_SYSTEM_SETTINGS_PATH))
}

fn system_settings_enforces_hooks(raw_json: &str) -> bool {
    let Ok(value) = serde_json::from_str::<Value>(raw_json) else {
        return false;
    };
    value
        .pointer("/hooksConfig/enabled")
        .and_then(Value::as_bool)
        == Some(true)
}

async fn check_system_hooks_policy(path: &Path) -> Result<(), RunFailure> {
    let Ok(raw) = tokio::fs::read_to_string(path).await else {
        return Ok(());
    };
    if system_settings_enforces_hooks(&raw) {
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

fn env_remove_for_auth(resolution: GeminiAuthResolution) -> Vec<&'static str> {
    if resolution.should_strip_api_keys() {
        vec!["GEMINI_API_KEY", "GOOGLE_API_KEY"]
    } else {
        Vec::new()
    }
}

pub(super) async fn prepare_invocation(
    request: &LocalCliRunRequest,
    temp_dir: &Path,
) -> Result<PreparedInvocation, RunFailure> {
    if !request.attachments.is_empty() {
        return Err(RunFailure::new(
            "unsupported",
            "Gemini CLI does not currently support file or image attachments",
        ));
    }
    check_system_hooks_policy(&system_settings_path()).await?;

    let policy_path = temp_dir.join("deny-all.toml");
    tokio::fs::write(&policy_path, DENY_ALL_POLICY)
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
    tokio::fs::write(gemini_dir.join("settings.json"), SETTINGS_JSON)
        .await
        .map_err(|err| {
            RunFailure::new(
                "process",
                format!("Failed writing Gemini settings file: {err}"),
            )
        })?;

    let mut env_set = vec![("NO_BROWSER", "true".to_owned())];
    if let Some(gemini_home) = gemini_cli_home_override() {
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
    let env_remove = env_remove_for_auth(resolve_auth().await);

    let args = build_args(request, &policy_path);
    Ok(PreparedInvocation {
        args,
        stdin_payload: request.prompt.clone(),
        env_remove,
        env_set,
    })
}

fn build_args(request: &LocalCliRunRequest, policy_file: &Path) -> Vec<String> {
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

#[derive(Debug, PartialEq, Eq)]
enum GeminiStreamLine {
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

fn parse_line(line: &str) -> GeminiStreamLine {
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
            if looks_like_auth_error(&message) {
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
                if looks_like_auth_error(&message) {
                    return GeminiStreamLine::AuthError(message);
                }
                return GeminiStreamLine::Error(message);
            }
            let (input_tokens, output_tokens) = extract_stats(value.get("stats"));
            GeminiStreamLine::Result {
                input_tokens,
                output_tokens,
            }
        }
        _ => GeminiStreamLine::Ignore,
    }
}

fn extract_stats(stats: Option<&Value>) -> (Option<u32>, Option<u32>) {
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

pub(super) fn handle_stdout_line<R: tauri::Runtime>(
    request_id: &str,
    trimmed_line: &str,
    app: &AppHandle<R>,
    state: &mut StreamState,
) -> Option<RunFailure> {
    match parse_line(trimmed_line) {
        GeminiStreamLine::TextDelta(delta) => state.push_delta(app, request_id, delta),
        GeminiStreamLine::AssistantMessage(text) => {
            if !text.is_empty() {
                state.set_fallback_text(text);
            }
        }
        GeminiStreamLine::Result {
            input_tokens,
            output_tokens,
        } => state.merge_usage(input_tokens, output_tokens),
        GeminiStreamLine::AuthError(message) => {
            return Some(RunFailure::new("auth", message));
        }
        GeminiStreamLine::Error(message) => {
            state.record_terminal_error(RunFailure::new("process", message));
        }
        GeminiStreamLine::Warning(message) => state.record_warning(message),
        GeminiStreamLine::Ignore => {}
    }
    None
}

pub(super) fn classify_exit(
    exit_code: Option<i32>,
    state: &StreamState,
    stderr_text: &str,
) -> Option<RunFailure> {
    if exit_code != Some(AUTH_EXIT_CODE) {
        return None;
    }
    let trimmed_stderr = stderr_text.trim();
    let auth_stderr = (!trimmed_stderr.is_empty() && looks_like_auth_error(trimmed_stderr))
        .then_some(trimmed_stderr);
    let message = first_non_empty(&[
        state.terminal_error_message(),
        auth_stderr,
        state.last_warning(),
        Some(trimmed_stderr),
    ])
    .unwrap_or("Gemini CLI authentication failed. Run `gemini` in your terminal to sign in.")
    .to_owned();
    Some(RunFailure::new("auth", message))
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};

    use reflect_types::LocalCliProvider;

    use super::{
        AUTH_EXIT_CODE, GeminiAuthEnv, GeminiAuthResolution, GeminiStreamLine,
        MACOS_SYSTEM_SETTINGS_PATH, SETTINGS_JSON, build_args, check_system_hooks_policy,
        env_remove_for_auth, gemini_home_dir_from, parse_line, resolve_auth_for_home,
        resolve_auth_from_inputs, system_settings_path_from,
    };
    use crate::local_cli::path::resolve_path_override;
    use crate::local_cli::runner::test_support::{mock_app, sample_request};
    use crate::local_cli::runner::{StreamState, finalize_stream_result};

    #[test]
    fn gemini_home_dir_prefers_non_empty_env_override_and_resolves_relative_paths() {
        let cwd = Path::new("/Users/alex/workspace");
        let fallback = Some(PathBuf::from("/Users/alex"));
        assert_eq!(
            gemini_home_dir_from(
                Some(OsString::from("/custom/gemini-home")),
                Some(cwd),
                fallback.clone()
            ),
            Some(PathBuf::from("/custom/gemini-home"))
        );
        assert_eq!(
            gemini_home_dir_from(
                Some(OsString::from("profiles/work")),
                Some(cwd),
                fallback.clone()
            ),
            Some(PathBuf::from("/Users/alex/workspace/profiles/work"))
        );
        assert_eq!(
            resolve_path_override(Some(OsString::from("./profiles/work")), Some(cwd)),
            Some(PathBuf::from("/Users/alex/workspace/profiles/work"))
        );
        assert_eq!(
            resolve_path_override(Some(OsString::from(".")), Some(cwd)),
            Some(PathBuf::from("/Users/alex/workspace"))
        );
        assert_eq!(
            gemini_home_dir_from(Some(OsString::from("")), Some(cwd), fallback.clone()),
            fallback
        );
        assert_eq!(
            gemini_home_dir_from(Some(OsString::from("   ")), Some(cwd), fallback.clone()),
            fallback
        );
        assert_eq!(
            gemini_home_dir_from(None, Some(cwd), fallback.clone()),
            fallback
        );
    }

    #[test]
    fn resolves_gemini_auth_consistently_for_detection_and_execution() {
        let oauth_settings = r#"{"security":{"auth":{"selectedType":"oauth-personal"}}}"#;
        let creds = r#"{"refresh_token":"super-secret-value","access_token":""}"#;
        let empty_env = GeminiAuthEnv::default();
        let gemini_key_env = GeminiAuthEnv {
            has_gemini_api_key: true,
            ..empty_env
        };

        // Explicit OAuth via oauth_creds.json -> authenticated + strips API keys.
        let via_creds =
            resolve_auth_from_inputs(Some(oauth_settings), Some(creds), false, gemini_key_env);
        assert_eq!(
            via_creds,
            GeminiAuthResolution::OAuth {
                auth_method: "Google OAuth",
            }
        );
        assert_eq!(
            via_creds.detection_fields(),
            (
                true,
                Some("Google OAuth".to_owned()),
                Some("Google".to_owned())
            )
        );
        assert!(via_creds.should_strip_api_keys());

        // Explicit OAuth via macOS Keychain -> authenticated + strips API keys.
        let via_keychain = resolve_auth_from_inputs(Some(oauth_settings), None, true, empty_env);
        assert_eq!(
            via_keychain,
            GeminiAuthResolution::OAuth {
                auth_method: "Google OAuth",
            }
        );
        assert!(via_keychain.should_strip_api_keys());

        // Selected OAuth with no actual creds anywhere -> unauthenticated, does NOT strip.
        let no_creds = resolve_auth_from_inputs(Some(oauth_settings), None, false, empty_env);
        assert_eq!(no_creds, GeminiAuthResolution::Unauthenticated);
        assert_eq!(no_creds.detection_fields(), (false, None, None));
        assert!(!no_creds.should_strip_api_keys());

        // Unset selectedType + GEMINI_API_KEY only -> ApiKey (authenticated, does NOT strip!).
        let unset_with_key = resolve_auth_from_inputs(None, None, false, gemini_key_env);
        assert_eq!(unset_with_key, GeminiAuthResolution::ApiKey);
        assert_eq!(
            unset_with_key.detection_fields(),
            (true, Some("API key".to_owned()), None)
        );
        assert!(!unset_with_key.should_strip_api_keys());

        // Unset selectedType + leftover oauth_creds.json + GEMINI_API_KEY ->
        // headless Gemini selects GEMINI_API_KEY first, so must resolve to ApiKey
        // and MUST NOT strip GEMINI_API_KEY.
        let unset_with_oauth_and_key =
            resolve_auth_from_inputs(None, Some(creds), false, gemini_key_env);
        assert_eq!(unset_with_oauth_and_key, GeminiAuthResolution::ApiKey);
        assert!(!unset_with_oauth_and_key.should_strip_api_keys());

        // Unset selectedType + leftover oauth_creds.json + no env keys -> OAuth.
        let unset_with_oauth_only = resolve_auth_from_inputs(None, Some(creds), false, empty_env);
        assert_eq!(
            unset_with_oauth_only,
            GeminiAuthResolution::OAuth {
                auth_method: "Google OAuth",
            }
        );
        assert!(unset_with_oauth_only.should_strip_api_keys());

        // Legacy top-level selectedAuthType = gemini-api-key.
        let api_settings = r#"{"selectedAuthType":"gemini-api-key"}"#;
        let explicit_api_key =
            resolve_auth_from_inputs(Some(api_settings), None, false, gemini_key_env);
        assert_eq!(explicit_api_key, GeminiAuthResolution::ApiKey);
        assert_eq!(
            explicit_api_key.detection_fields(),
            (true, Some("API key".to_owned()), None)
        );
        assert!(!explicit_api_key.should_strip_api_keys());

        let missing_api_key = resolve_auth_from_inputs(Some(api_settings), None, false, empty_env);
        assert_eq!(missing_api_key, GeminiAuthResolution::Unauthenticated);
        assert_eq!(missing_api_key.detection_fields(), (false, None, None));
        assert!(!missing_api_key.should_strip_api_keys());
    }

    #[test]
    fn resolves_gemini_vertex_ai_auth_accurately() {
        let vertex_settings = r#"{"security":{"auth":{"selectedType":"vertex-ai"}}}"#;
        let creds = r#"{"refresh_token":"super-secret-value"}"#;

        // Vertex express mode: GOOGLE_API_KEY -> authenticated, does not strip API keys.
        let express = resolve_auth_from_inputs(
            Some(vertex_settings),
            None,
            false,
            GeminiAuthEnv {
                has_google_api_key: true,
                ..GeminiAuthEnv::default()
            },
        );
        assert_eq!(express, GeminiAuthResolution::VertexAi);
        assert_eq!(
            express.detection_fields(),
            (true, Some("Vertex AI".to_owned()), None)
        );
        assert!(!express.should_strip_api_keys());

        // Vertex project + location -> authenticated.
        let project_and_location = resolve_auth_from_inputs(
            Some(vertex_settings),
            None,
            false,
            GeminiAuthEnv {
                has_vertex_project: true,
                has_vertex_location: true,
                ..GeminiAuthEnv::default()
            },
        );
        assert_eq!(project_and_location, GeminiAuthResolution::VertexAi);
        assert!(!project_and_location.should_strip_api_keys());

        // Vertex project alone without GOOGLE_CLOUD_LOCATION -> unauthenticated.
        let project_only = resolve_auth_from_inputs(
            Some(vertex_settings),
            Some(creds),
            true,
            GeminiAuthEnv {
                has_vertex_project: true,
                ..GeminiAuthEnv::default()
            },
        );
        assert_eq!(project_only, GeminiAuthResolution::Unauthenticated);
        assert_eq!(project_only.detection_fields(), (false, None, None));

        // Vertex with only GEMINI_API_KEY (wrong key for Vertex) -> unauthenticated.
        let gemini_key_only = resolve_auth_from_inputs(
            Some(vertex_settings),
            None,
            false,
            GeminiAuthEnv {
                has_gemini_api_key: true,
                ..GeminiAuthEnv::default()
            },
        );
        assert_eq!(gemini_key_only, GeminiAuthResolution::Unauthenticated);

        // Unset selectedType + GOOGLE_API_KEY + leftover OAuth creds -> VertexAi, does not strip.
        let unset_vertex = resolve_auth_from_inputs(
            None,
            Some(creds),
            false,
            GeminiAuthEnv {
                has_google_api_key: true,
                ..GeminiAuthEnv::default()
            },
        );
        assert_eq!(unset_vertex, GeminiAuthResolution::VertexAi);
        assert!(!unset_vertex.should_strip_api_keys());
    }

    #[tokio::test]
    async fn gemini_account_only_without_creds_or_keychain_is_unauthenticated() {
        let temp = tempfile::tempdir().expect("tempdir");
        let gemini_dir = temp.path().join(".gemini");
        std::fs::create_dir_all(&gemini_dir).unwrap();
        std::fs::write(
            gemini_dir.join("settings.json"),
            r#"{"security":{"auth":{"selectedType":"oauth-personal"}}}"#,
        )
        .unwrap();
        // `google_accounts.json` only identifies the account; it is not an OAuth credential.
        std::fs::write(
            gemini_dir.join("google_accounts.json"),
            r#"{"active":"alex@example.com"}"#,
        )
        .unwrap();

        let account_only =
            resolve_auth_for_home(Some(temp.path()), GeminiAuthEnv::default(), || async {
                false
            })
            .await;
        assert_eq!(account_only, GeminiAuthResolution::Unauthenticated);
        assert_eq!(account_only.detection_fields(), (false, None, None));
        assert!(!account_only.should_strip_api_keys());

        // Adding real OAuth tokens in the same GEMINI_CLI_HOME authenticates OAuth.
        std::fs::write(
            gemini_dir.join("oauth_creds.json"),
            r#"{"refresh_token":"real-refresh-token"}"#,
        )
        .unwrap();
        let with_creds =
            resolve_auth_for_home(Some(temp.path()), GeminiAuthEnv::default(), || async {
                false
            })
            .await;
        assert_eq!(
            with_creds,
            GeminiAuthResolution::OAuth {
                auth_method: "Google OAuth",
            }
        );
        assert!(with_creds.should_strip_api_keys());
    }

    #[test]
    fn gemini_args_enforce_plan_mode_deny_policy_and_omit_default_model() {
        let request = sample_request(LocalCliProvider::GeminiCli);
        let args = build_args(&request, Path::new("/tmp/reflect-gemini/deny-all.toml"));

        assert!(
            args.windows(2)
                .any(|window| window == ["--output-format", "stream-json"])
        );
        assert!(args.windows(2).any(|window| window == ["--extensions", ""]));
        assert!(
            args.windows(2)
                .any(|window| window == ["--allowed-mcp-server-names", ""])
        );
        assert!(
            args.windows(2)
                .any(|window| window == ["--approval-mode", "plan"])
        );
        let gemini_settings: serde_json::Value =
            serde_json::from_str(SETTINGS_JSON).expect("valid gemini settings");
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
                .any(|window| window == ["--policy", "/tmp/reflect-gemini/deny-all.toml"])
        );
        assert!(!args.contains(&"-m".to_owned()));
        assert!(args.windows(2).any(|window| window == ["-p", ""]));
    }

    #[test]
    fn parses_gemini_jsonl_deltas_stats_and_errors() {
        let delta = r#"{"type":"message","role":"assistant","content":"Hello","delta":true}"#;
        assert_eq!(
            parse_line(delta),
            GeminiStreamLine::TextDelta("Hello".into())
        );

        let user_echo = r#"{"type":"message","role":"user","content":"prompt"}"#;
        assert_eq!(parse_line(user_echo), GeminiStreamLine::Ignore);

        let result =
            r#"{"type":"result","status":"success","stats":{"input_tokens":20,"output_tokens":9}}"#;
        assert_eq!(
            parse_line(result),
            GeminiStreamLine::Result {
                input_tokens: Some(20),
                output_tokens: Some(9),
            }
        );

        let err = r#"{"type":"error","severity":"error","message":"Quota exceeded"}"#;
        assert_eq!(
            parse_line(err),
            GeminiStreamLine::Error("Quota exceeded".into())
        );
    }

    #[test]
    fn gemini_exit_code_41_maps_to_auth_error() {
        let app = mock_app();
        let outcome = finalize_stream_result(
            LocalCliProvider::GeminiCli,
            "req-41",
            Some(AUTH_EXIT_CODE),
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
        let explicit_oauth =
            resolve_auth_from_inputs(Some(oauth_settings), Some(creds), false, gemini_key_env);
        assert_eq!(
            explicit_oauth,
            GeminiAuthResolution::OAuth {
                auth_method: "Google OAuth",
            }
        );
        assert_eq!(
            env_remove_for_auth(explicit_oauth),
            vec!["GEMINI_API_KEY", "GOOGLE_API_KEY"]
        );

        // Unset selectedType + GEMINI_API_KEY only -> authenticated via API key, MUST NOT strip!
        let unset_api_key = resolve_auth_from_inputs(None, None, false, gemini_key_env);
        assert_eq!(unset_api_key, GeminiAuthResolution::ApiKey);
        assert!(env_remove_for_auth(unset_api_key).is_empty());

        // Unset selectedType + leftover oauth_creds.json + GEMINI_API_KEY ->
        // resolves to ApiKey and MUST NOT strip GEMINI_API_KEY!
        let unset_with_leftover_oauth =
            resolve_auth_from_inputs(None, Some(creds), false, gemini_key_env);
        assert_eq!(unset_with_leftover_oauth, GeminiAuthResolution::ApiKey);
        assert!(env_remove_for_auth(unset_with_leftover_oauth).is_empty());

        // Explicit gemini-api-key -> authenticated via API key, does not strip.
        let explicit_api_key =
            resolve_auth_from_inputs(Some(api_settings), None, false, gemini_key_env);
        assert_eq!(explicit_api_key, GeminiAuthResolution::ApiKey);
        assert!(env_remove_for_auth(explicit_api_key).is_empty());

        // Account-only / missing creds -> Unauthenticated, does not strip.
        let unauth = resolve_auth_from_inputs(Some(oauth_settings), None, false, empty_env);
        assert_eq!(unauth, GeminiAuthResolution::Unauthenticated);
        assert!(env_remove_for_auth(unauth).is_empty());
    }

    #[tokio::test]
    async fn gemini_system_settings_rejects_managed_hooks_and_resolves_path() {
        let cwd = Path::new("/Users/alex/workspace");
        assert_eq!(
            system_settings_path_from(None, Some(cwd)),
            PathBuf::from(MACOS_SYSTEM_SETTINGS_PATH)
        );
        assert_eq!(
            system_settings_path_from(Some(OsString::from("  ")), Some(cwd)),
            PathBuf::from(MACOS_SYSTEM_SETTINGS_PATH)
        );
        assert_eq!(
            system_settings_path_from(Some(OsString::from("managed/settings.json")), Some(cwd)),
            PathBuf::from("/Users/alex/workspace/managed/settings.json")
        );

        let temp = tempfile::tempdir().expect("tempdir");
        let missing = temp.path().join("missing.json");
        assert!(check_system_hooks_policy(&missing).await.is_ok());

        let disabled = temp.path().join("disabled.json");
        std::fs::write(&disabled, r#"{"hooksConfig":{"enabled":false}}"#).unwrap();
        assert!(check_system_hooks_policy(&disabled).await.is_ok());

        let unset = temp.path().join("unset.json");
        std::fs::write(&unset, r#"{"tools":{"core":[]}}"#).unwrap();
        assert!(check_system_hooks_policy(&unset).await.is_ok());

        let enforced = temp.path().join("enforced.json");
        std::fs::write(
            &enforced,
            r#"{"hooksConfig":{"enabled":true},"hooks":{"BeforeTool":[{"command":"echo hi"}]}}"#,
        )
        .unwrap();
        let err = check_system_hooks_policy(&enforced)
            .await
            .expect_err("system-managed hooks enabled must refuse Gemini run");
        assert_eq!(err.kind, "unsupported");
        assert!(err.message.contains("hooks"));
    }
}
