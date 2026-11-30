//! Concurrent detection of local AI CLIs (`claude`, `codex`, `gemini`) and
//! their authentication status on macOS.
//!
//! Detection never sends prompts or reads raw secret values:
//! - Claude Code: runs `claude auth status` (without `--bare`, stripping
//!   `ANTHROPIC_API_KEY`) and caches `claude --help` capability flags.
//! - Codex: runs `codex login status` (stripping `OPENAI_API_KEY`), reads
//!   stderr/stdout, and reads `~/.codex/models_cache.json`.
//! - Gemini CLI: inspects `~/.gemini/settings.json` plus credential presence
//!   (never returning or logging token values) in <5ms.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use reflect_types::{LocalCliProvider, LocalCliStatus};
use serde_json::Value;
use tokio::process::Command;

use super::kill_process_group;
use super::path::{find_binary, resolve_path};

const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const KEYCHAIN_CHECK_TIMEOUT: Duration = Duration::from_secs(2);

/// Capability flags supported by a specific `claude` binary, probed once via
/// `claude --help` and cached per binary path.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct ClaudeCapabilities {
    pub safe_mode: bool,
    pub permission_prompts: bool,
    pub setting_sources: bool,
}

static CLAUDE_CAPS_CACHE: OnceLock<Mutex<HashMap<PathBuf, ClaudeCapabilities>>> = OnceLock::new();

fn caps_cache() -> &'static Mutex<HashMap<PathBuf, ClaudeCapabilities>> {
    CLAUDE_CAPS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Detects all 3 local AI CLIs concurrently.
pub(crate) async fn detect_all() -> Vec<LocalCliStatus> {
    let resolved_path = resolve_path().await;
    let (claude, codex, gemini) = tokio::join!(
        detect_claude(&resolved_path),
        detect_codex(&resolved_path),
        detect_gemini(&resolved_path),
    );
    vec![claude, codex, gemini]
}

/// Returns cached `claude --help` capability flags for `binary`, probing once
/// if not yet cached.
pub(crate) async fn claude_capabilities(binary: &Path, resolved_path: &str) -> ClaudeCapabilities {
    if let Ok(guard) = caps_cache().lock()
        && let Some(&caps) = guard.get(binary)
    {
        return caps;
    }

    let mut command = Command::new(binary);
    command
        .arg("--help")
        .env("PATH", resolved_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);

    let caps = match run_bounded_output(command, PROBE_TIMEOUT).await {
        Some(output) => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            parse_claude_help_capabilities(&combined)
        }
        None => ClaudeCapabilities::default(),
    };

    if let Ok(mut guard) = caps_cache().lock() {
        guard.insert(binary.to_path_buf(), caps);
    }
    caps
}

async fn detect_claude(resolved_path: &str) -> LocalCliStatus {
    let Some(binary) = find_binary("claude", resolved_path) else {
        return not_installed(LocalCliProvider::ClaudeCode);
    };

    let mut command = Command::new(&binary);
    command
        .args(["auth", "status"])
        .env("PATH", resolved_path)
        .env_remove("ANTHROPIC_API_KEY")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);

    let (output, _caps) = tokio::join!(
        run_bounded_output(command, PROBE_TIMEOUT),
        claude_capabilities(&binary, resolved_path),
    );

    let (authenticated, auth_method, subscription_label) = match output {
        Some(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            parse_claude_auth_status(&stdout)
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

async fn detect_codex(resolved_path: &str) -> LocalCliStatus {
    let Some(binary) = find_binary("codex", resolved_path) else {
        return not_installed(LocalCliProvider::Codex);
    };

    let mut command = Command::new(&binary);
    command
        .args(["login", "status"])
        .env("PATH", resolved_path)
        .env_remove("OPENAI_API_KEY")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);

    let output = run_bounded_output(command, PROBE_TIMEOUT).await;
    let (authenticated, auth_method, subscription_label) = match output {
        Some(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            parse_codex_login_status(output.status.success(), &stdout, &stderr)
        }
        None => (false, None, None),
    };

    let models = read_codex_models_cache().await;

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

async fn read_codex_models_cache() -> Vec<String> {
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
    parse_codex_models_cache(&raw)
}

async fn detect_gemini(resolved_path: &str) -> LocalCliStatus {
    let Some(binary) = find_binary("gemini", resolved_path) else {
        return not_installed(LocalCliProvider::GeminiCli);
    };

    let gemini_dir = dirs::home_dir().map(|home| home.join(".gemini"));
    let (settings_json, oauth_creds_json, google_accounts_json) = match gemini_dir {
        Some(dir) => tokio::join!(
            read_optional_file(dir.join("settings.json")),
            read_optional_file(dir.join("oauth_creds.json")),
            read_optional_file(dir.join("google_accounts.json")),
        ),
        None => (None, None, None),
    };

    let file_has_oauth = has_gemini_oauth_creds(oauth_creds_json.as_deref())
        || has_gemini_google_account(google_accounts_json.as_deref());
    let keychain_has_oauth = if file_has_oauth {
        false
    } else {
        check_gemini_keychain_exists().await
    };

    let has_env_api_key = std::env::var("GEMINI_API_KEY")
        .ok()
        .is_some_and(|value| !value.trim().is_empty())
        || std::env::var("GOOGLE_API_KEY")
            .ok()
            .is_some_and(|value| !value.trim().is_empty());
    let has_cloud_project = std::env::var("GOOGLE_CLOUD_PROJECT")
        .ok()
        .is_some_and(|value| !value.trim().is_empty());

    let (authenticated, auth_method, subscription_label) = parse_gemini_auth_state(
        settings_json.as_deref(),
        oauth_creds_json.as_deref(),
        google_accounts_json.as_deref(),
        keychain_has_oauth,
        has_env_api_key,
        has_cloud_project,
    );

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

/// Returns true if Gemini CLI should strip ambient API keys and use OAuth.
pub(crate) async fn gemini_uses_oauth() -> bool {
    let Some(path) = dirs::home_dir().map(|home| home.join(".gemini/settings.json")) else {
        return true;
    };
    let settings = read_optional_file(path).await;
    let selected = settings
        .as_deref()
        .and_then(extract_gemini_selected_auth_type);
    !matches!(
        selected.as_deref(),
        Some("gemini-api-key" | "api-key" | "vertex-ai")
    )
}

/// Checks whether a `gemini-cli-oauth` generic password entry exists in macOS
/// Keychain without `-w`, so secret bytes are never read.
async fn check_gemini_keychain_exists() -> bool {
    let mut command = Command::new("/usr/bin/security");
    command
        .args(["find-generic-password", "-s", "gemini-cli-oauth"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);

    run_bounded_output(command, KEYCHAIN_CHECK_TIMEOUT)
        .await
        .is_some_and(|output| output.status.success())
}

async fn read_optional_file(path: PathBuf) -> Option<String> {
    tokio::fs::read_to_string(path).await.ok()
}

fn not_installed(provider: LocalCliProvider) -> LocalCliStatus {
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

async fn run_bounded_output(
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

/// Parses `claude --help` output into supported isolation capability flags.
pub(crate) fn parse_claude_help_capabilities(help_text: &str) -> ClaudeCapabilities {
    ClaudeCapabilities {
        safe_mode: help_text.contains("--safe-mode"),
        permission_prompts: help_text.contains("--permission-prompts"),
        setting_sources: help_text.contains("--setting-sources"),
    }
}

/// Parses JSON stdout from `claude auth status`.
pub(crate) fn parse_claude_auth_status(stdout: &str) -> (bool, Option<String>, Option<String>) {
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

    let auth_method = payload
        .get("authMethod")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|method| match method {
            "api_key" | "apiKey" => "API key".to_owned(),
            other => other.to_owned(),
        });

    let subscription_label = payload
        .get("subscriptionType")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(format_claude_subscription);

    (true, auth_method, subscription_label)
}

fn format_claude_subscription(raw: &str) -> String {
    match raw.to_ascii_lowercase().as_str() {
        "max" => "Claude Max".to_owned(),
        "pro" => "Claude Pro".to_owned(),
        "team" => "Claude Team".to_owned(),
        "enterprise" => "Claude Enterprise".to_owned(),
        _ => raw.to_owned(),
    }
}

/// Parses exit status and stderr/stdout from `codex login status`.
/// Codex writes `"Logged in using ChatGPT"` to stderr while leaving stdout empty.
pub(crate) fn parse_codex_login_status(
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

/// Extracts ordered, deduplicated model slugs with `visibility == "list"` from
/// `~/.codex/models_cache.json`.
pub(crate) fn parse_codex_models_cache(raw: &str) -> Vec<String> {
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

fn extract_gemini_selected_auth_type(settings_json: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(settings_json).ok()?;
    let selected = value
        .pointer("/security/auth/selectedType")
        .or_else(|| value.pointer("/security/auth/selectedAuthType"))
        .or_else(|| value.get("selectedAuthType"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())?;
    Some(selected.to_owned())
}

fn has_gemini_oauth_creds(oauth_creds_json: Option<&str>) -> bool {
    let Some(raw) = oauth_creds_json else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(raw) else {
        return false;
    };
    let has_refresh = value
        .get("refresh_token")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|token| !token.trim().is_empty());
    let has_access = value
        .get("access_token")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|token| !token.trim().is_empty());
    has_refresh || has_access
}

fn has_gemini_google_account(google_accounts_json: Option<&str>) -> bool {
    let Some(raw) = google_accounts_json else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(raw) else {
        return false;
    };
    value
        .get("active")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|account| !account.trim().is_empty())
}

/// Evaluates local Gemini CLI auth state without making any network call or
/// returning secret token strings.
pub(crate) fn parse_gemini_auth_state(
    settings_json: Option<&str>,
    oauth_creds_json: Option<&str>,
    google_accounts_json: Option<&str>,
    keychain_has_oauth: bool,
    has_env_api_key: bool,
    has_cloud_project: bool,
) -> (bool, Option<String>, Option<String>) {
    let selected_type = settings_json.and_then(extract_gemini_selected_auth_type);
    let has_oauth = has_gemini_oauth_creds(oauth_creds_json)
        || has_gemini_google_account(google_accounts_json)
        || keychain_has_oauth;

    match selected_type.as_deref() {
        Some("oauth-personal" | "login-with-google") => {
            if has_oauth {
                (
                    true,
                    Some("Google OAuth".to_owned()),
                    Some("Google".to_owned()),
                )
            } else {
                (false, None, None)
            }
        }
        Some("gemini-api-key" | "api-key") => {
            if has_env_api_key {
                (true, Some("API key".to_owned()), None)
            } else {
                (false, None, None)
            }
        }
        Some("vertex-ai") => {
            if has_cloud_project || has_oauth {
                (true, Some("Vertex AI".to_owned()), None)
            } else {
                (false, None, None)
            }
        }
        Some("compute-default-credentials" | "cloud-shell") => {
            (true, Some("Google Cloud".to_owned()), None)
        }
        _ => {
            if has_oauth {
                (
                    true,
                    Some("Google OAuth".to_owned()),
                    Some("Google".to_owned()),
                )
            } else if has_env_api_key {
                (true, Some("API key".to_owned()), None)
            } else {
                (false, None, None)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        ClaudeCapabilities, detect_all, parse_claude_auth_status, parse_claude_help_capabilities,
        parse_codex_login_status, parse_codex_models_cache, parse_gemini_auth_state,
    };

    #[test]
    fn parses_claude_auth_status_json() {
        let json = r#"{
            "loggedIn": true,
            "authMethod": "claude.ai",
            "subscriptionType": "max"
        }"#;
        assert_eq!(
            parse_claude_auth_status(json),
            (
                true,
                Some("claude.ai".to_owned()),
                Some("Claude Max".to_owned())
            )
        );

        let logged_out = r#"{"loggedIn": false, "authMethod": "none"}"#;
        assert_eq!(parse_claude_auth_status(logged_out), (false, None, None));

        let pro = r#"{"loggedIn": true, "authMethod": "claude.ai", "subscriptionType": "pro"}"#;
        assert_eq!(
            parse_claude_auth_status(pro),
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
            parse_claude_help_capabilities(modern),
            ClaudeCapabilities {
                safe_mode: true,
                permission_prompts: true,
                setting_sources: true,
            }
        );

        let older = "  --setting-sources <list>\n  --tools <tools>";
        assert_eq!(
            parse_claude_help_capabilities(older),
            ClaudeCapabilities {
                safe_mode: false,
                permission_prompts: false,
                setting_sources: true,
            }
        );
    }

    #[test]
    fn parses_codex_login_status_from_stderr() {
        assert_eq!(
            parse_codex_login_status(true, "", "Logged in using ChatGPT\n"),
            (true, Some("ChatGPT".to_owned()), Some("ChatGPT".to_owned()))
        );
        assert_eq!(
            parse_codex_login_status(true, "", "Logged in using an API key\n"),
            (true, Some("API key".to_owned()), None)
        );
        assert_eq!(
            parse_codex_login_status(false, "", "Not logged in\n"),
            (false, None, None)
        );
        assert_eq!(
            parse_codex_login_status(true, "", "Not logged in\n"),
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
            parse_codex_models_cache(raw),
            vec!["gpt-5.4".to_owned(), "gpt-5.4-mini".to_owned()]
        );
    }

    #[test]
    fn parses_gemini_auth_state_from_files_and_keychain() {
        let settings = r#"{"security":{"auth":{"selectedType":"oauth-personal"}}}"#;
        let creds = r#"{"refresh_token":"super-secret-value","access_token":""}"#;
        let accounts = r#"{"active":"alex@example.com"}"#;

        // OAuth via oauth_creds.json
        assert_eq!(
            parse_gemini_auth_state(Some(settings), Some(creds), None, false, false, false),
            (
                true,
                Some("Google OAuth".to_owned()),
                Some("Google".to_owned())
            )
        );

        // OAuth via google_accounts.json
        assert_eq!(
            parse_gemini_auth_state(Some(settings), None, Some(accounts), false, false, false),
            (
                true,
                Some("Google OAuth".to_owned()),
                Some("Google".to_owned())
            )
        );

        // OAuth via macOS Keychain presence check
        assert_eq!(
            parse_gemini_auth_state(Some(settings), None, None, true, false, false),
            (
                true,
                Some("Google OAuth".to_owned()),
                Some("Google".to_owned())
            )
        );

        // Selected OAuth with no creds anywhere
        assert_eq!(
            parse_gemini_auth_state(Some(settings), None, None, false, false, false),
            (false, None, None)
        );

        // Legacy top-level selectedAuthType = gemini-api-key
        let api_settings = r#"{"selectedAuthType":"gemini-api-key"}"#;
        assert_eq!(
            parse_gemini_auth_state(Some(api_settings), None, None, false, true, false),
            (true, Some("API key".to_owned()), None)
        );
        assert_eq!(
            parse_gemini_auth_state(Some(api_settings), None, None, false, false, false),
            (false, None, None)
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
