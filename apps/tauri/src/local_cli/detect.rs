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
use std::ffi::OsString;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};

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

type ClaudeCapsCacheKey = (PathBuf, Option<SystemTime>);

static CLAUDE_CAPS_CACHE: OnceLock<Mutex<HashMap<ClaudeCapsCacheKey, ClaudeCapabilities>>> =
    OnceLock::new();

fn caps_cache() -> &'static Mutex<HashMap<ClaudeCapsCacheKey, ClaudeCapabilities>> {
    CLAUDE_CAPS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn claude_caps_cache_key(binary: &Path) -> ClaudeCapsCacheKey {
    let modified = std::fs::metadata(binary)
        .and_then(|meta| meta.modified())
        .ok();
    (binary.to_path_buf(), modified)
}

fn clear_claude_caps_cache() {
    if let Ok(mut guard) = caps_cache().lock() {
        guard.clear();
    }
}

/// Detects all 3 local AI CLIs concurrently.
pub(crate) async fn detect_all() -> Vec<LocalCliStatus> {
    clear_claude_caps_cache();
    let resolved_path = resolve_path().await;
    let (claude, codex, gemini) = tokio::join!(
        detect_claude(&resolved_path),
        detect_codex(&resolved_path),
        detect_gemini(&resolved_path),
    );
    vec![claude, codex, gemini]
}

/// Returns cached `claude --help` capability flags for `binary`, probing if
/// not yet cached or if the binary's modification time changed.
///
/// Failed or empty probes are never cached so a transient error or timeout
/// cannot poison later invocations.
pub(crate) async fn claude_capabilities(binary: &Path, resolved_path: &str) -> ClaudeCapabilities {
    let key = claude_caps_cache_key(binary);
    if let Ok(guard) = caps_cache().lock()
        && let Some(&caps) = guard.get(&key)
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

    match run_bounded_output(command, PROBE_TIMEOUT).await {
        Some(output) if output.status.success() && !output.stdout.is_empty() => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            let caps = parse_claude_help_capabilities(&combined);
            if let Ok(mut guard) = caps_cache().lock() {
                guard.retain(|(cached_path, _), _| cached_path != binary);
                guard.insert(key, caps);
            }
            caps
        }
        _ => ClaudeCapabilities::default(),
    }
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

/// Unified Gemini CLI authentication resolution shared by detection and
/// execution so both always agree on auth status and API-key stripping.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum GeminiAuthResolution {
    OAuth { auth_method: &'static str },
    ApiKey,
    VertexAi,
    GoogleCloud,
    Unauthenticated,
}

impl GeminiAuthResolution {
    /// Returns true only when Gemini should authenticate via OAuth and strip
    /// ambient `GEMINI_API_KEY` / `GOOGLE_API_KEY` environment variables.
    pub(crate) fn should_strip_api_keys(self) -> bool {
        matches!(self, Self::OAuth { .. })
    }

    /// Maps the resolved auth mode into `(authenticated, auth_method, subscription_label)`
    /// for `LocalCliStatus`.
    pub(crate) fn detection_fields(self) -> (bool, Option<String>, Option<String>) {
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
pub(crate) struct GeminiAuthEnv {
    pub has_gemini_api_key: bool,
    pub has_google_api_key: bool,
    pub has_vertex_project: bool,
    pub has_vertex_location: bool,
}

impl GeminiAuthEnv {
    pub(crate) fn from_process_env() -> Self {
        Self {
            has_gemini_api_key: has_non_empty_env("GEMINI_API_KEY"),
            has_google_api_key: has_non_empty_env("GOOGLE_API_KEY"),
            has_vertex_project: has_non_empty_env("GOOGLE_CLOUD_PROJECT"),
            has_vertex_location: has_non_empty_env("GOOGLE_CLOUD_LOCATION"),
        }
    }

    pub(crate) fn has_vertex_auth(self) -> bool {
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
pub(crate) fn gemini_cli_home_override() -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok();
    resolve_gemini_home_override(std::env::var_os("GEMINI_CLI_HOME"), cwd.as_deref())
}

fn resolve_gemini_home_override(
    env_override: Option<OsString>,
    cwd: Option<&Path>,
) -> Option<PathBuf> {
    let raw = env_override.filter(|value| !value.to_string_lossy().trim().is_empty())?;
    let path = PathBuf::from(raw);
    if path.is_absolute() {
        Some(path)
    } else if let Some(cwd) = cwd {
        let trimmed = path.strip_prefix(".").unwrap_or(&path);
        if trimmed.as_os_str().is_empty() {
            Some(cwd.to_path_buf())
        } else {
            Some(cwd.join(trimmed))
        }
    } else {
        Some(path)
    }
}

/// Resolves the home directory under which Gemini CLI stores `.gemini/`,
/// respecting a non-empty `GEMINI_CLI_HOME` override (resolved to an absolute
/// path when relative) and falling back to the user's home directory.
pub(crate) fn gemini_home_dir() -> Option<PathBuf> {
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
    resolve_gemini_home_override(env_override, cwd).or(fallback_home)
}

async fn detect_gemini(resolved_path: &str) -> LocalCliStatus {
    let Some(binary) = find_binary("gemini", resolved_path) else {
        return not_installed(LocalCliProvider::GeminiCli);
    };

    let (authenticated, auth_method, subscription_label) =
        resolve_gemini_auth().await.detection_fields();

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
/// both `detect_gemini` and `runner::prepare_invocation`.
pub(crate) async fn resolve_gemini_auth() -> GeminiAuthResolution {
    let env = GeminiAuthEnv::from_process_env();
    let home = gemini_home_dir();
    resolve_gemini_auth_for_home(home.as_deref(), env, check_gemini_keychain_exists).await
}

async fn resolve_gemini_auth_for_home<F, Fut>(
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
        .and_then(extract_gemini_selected_auth_type);
    let file_has_oauth = has_gemini_oauth_creds(oauth_creds_json.as_deref());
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

    resolve_gemini_auth_from_inputs(
        settings_json.as_deref(),
        oauth_creds_json.as_deref(),
        keychain_has_oauth,
        env,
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

/// Evaluates local Gemini CLI auth resolution without making any network call
/// or returning secret token strings.
///
/// Only actual OAuth credential evidence (`oauth_creds.json` tokens or macOS
/// Keychain `gemini-cli-oauth`) counts as OAuth authentication; account
/// metadata files such as `google_accounts.json` are not credentials.
pub(crate) fn resolve_gemini_auth_from_inputs(
    settings_json: Option<&str>,
    oauth_creds_json: Option<&str>,
    keychain_has_oauth: bool,
    env: GeminiAuthEnv,
) -> GeminiAuthResolution {
    let selected_type = settings_json.and_then(extract_gemini_selected_auth_type);
    let has_oauth = has_gemini_oauth_creds(oauth_creds_json) || keychain_has_oauth;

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

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};
    use std::time::{Duration, SystemTime};

    use super::{
        ClaudeCapabilities, GeminiAuthEnv, GeminiAuthResolution, claude_capabilities,
        clear_claude_caps_cache, detect_all, gemini_home_dir_from, parse_claude_auth_status,
        parse_claude_help_capabilities, parse_codex_login_status, parse_codex_models_cache,
        resolve_gemini_auth_for_home, resolve_gemini_auth_from_inputs,
        resolve_gemini_home_override,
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

    #[tokio::test]
    async fn claude_capabilities_does_not_cache_failures_and_invalidates_on_mtime_change() {
        let temp = tempfile::tempdir().expect("tempdir");
        let binary = temp.path().join("claude");
        let counter_file = temp.path().join("invocations");

        // 1. Failed probe (non-zero exit) must NOT be cached.
        std::fs::write(&binary, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();

        let failed = claude_capabilities(&binary, "/usr/bin:/bin").await;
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

        let caps_v1 = claude_capabilities(&binary, "/usr/bin:/bin").await;
        assert_eq!(
            caps_v1,
            ClaudeCapabilities {
                safe_mode: false,
                permission_prompts: false,
                setting_sources: true,
            }
        );

        // Second call with unchanged mtime hits cache (counter stays at 1 line).
        let caps_v1_cached = claude_capabilities(&binary, "/usr/bin:/bin").await;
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

        let caps_v2 = claude_capabilities(&binary, "/usr/bin:/bin").await;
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
        clear_claude_caps_cache();
        let caps_v2_refreshed = claude_capabilities(&binary, "/usr/bin:/bin").await;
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
            resolve_gemini_home_override(Some(OsString::from("./profiles/work")), Some(cwd)),
            Some(PathBuf::from("/Users/alex/workspace/profiles/work"))
        );
        assert_eq!(
            resolve_gemini_home_override(Some(OsString::from(".")), Some(cwd)),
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
        let via_creds = resolve_gemini_auth_from_inputs(
            Some(oauth_settings),
            Some(creds),
            false,
            gemini_key_env,
        );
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
        let via_keychain =
            resolve_gemini_auth_from_inputs(Some(oauth_settings), None, true, empty_env);
        assert_eq!(
            via_keychain,
            GeminiAuthResolution::OAuth {
                auth_method: "Google OAuth",
            }
        );
        assert!(via_keychain.should_strip_api_keys());

        // Selected OAuth with no actual creds anywhere -> unauthenticated, does NOT strip.
        let no_creds =
            resolve_gemini_auth_from_inputs(Some(oauth_settings), None, false, empty_env);
        assert_eq!(no_creds, GeminiAuthResolution::Unauthenticated);
        assert_eq!(no_creds.detection_fields(), (false, None, None));
        assert!(!no_creds.should_strip_api_keys());

        // Unset selectedType + GEMINI_API_KEY only -> ApiKey (authenticated, does NOT strip!).
        let unset_with_key = resolve_gemini_auth_from_inputs(None, None, false, gemini_key_env);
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
            resolve_gemini_auth_from_inputs(None, Some(creds), false, gemini_key_env);
        assert_eq!(unset_with_oauth_and_key, GeminiAuthResolution::ApiKey);
        assert!(!unset_with_oauth_and_key.should_strip_api_keys());

        // Unset selectedType + leftover oauth_creds.json + no env keys -> OAuth.
        let unset_with_oauth_only =
            resolve_gemini_auth_from_inputs(None, Some(creds), false, empty_env);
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
            resolve_gemini_auth_from_inputs(Some(api_settings), None, false, gemini_key_env);
        assert_eq!(explicit_api_key, GeminiAuthResolution::ApiKey);
        assert_eq!(
            explicit_api_key.detection_fields(),
            (true, Some("API key".to_owned()), None)
        );
        assert!(!explicit_api_key.should_strip_api_keys());

        let missing_api_key =
            resolve_gemini_auth_from_inputs(Some(api_settings), None, false, empty_env);
        assert_eq!(missing_api_key, GeminiAuthResolution::Unauthenticated);
        assert_eq!(missing_api_key.detection_fields(), (false, None, None));
        assert!(!missing_api_key.should_strip_api_keys());
    }

    #[test]
    fn resolves_gemini_vertex_ai_auth_accurately() {
        let vertex_settings = r#"{"security":{"auth":{"selectedType":"vertex-ai"}}}"#;
        let creds = r#"{"refresh_token":"super-secret-value"}"#;

        // Vertex express mode: GOOGLE_API_KEY -> authenticated, does not strip API keys.
        let express = resolve_gemini_auth_from_inputs(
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
        let project_and_location = resolve_gemini_auth_from_inputs(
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
        let project_only = resolve_gemini_auth_from_inputs(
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
        let gemini_key_only = resolve_gemini_auth_from_inputs(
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
        let unset_vertex = resolve_gemini_auth_from_inputs(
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
            resolve_gemini_auth_for_home(Some(temp.path()), GeminiAuthEnv::default(), || async {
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
            resolve_gemini_auth_for_home(Some(temp.path()), GeminiAuthEnv::default(), || async {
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

    #[tokio::test]
    #[ignore = "live local-machine probe for installed claude/codex/gemini CLIs"]
    async fn live_detect_all_on_this_mac() {
        let statuses = detect_all().await;
        assert_eq!(statuses.len(), 3);
        eprintln!("live local CLI statuses: {statuses:#?}");
    }
}
