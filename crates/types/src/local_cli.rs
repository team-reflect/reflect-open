//! Wire types for macOS local AI CLI auto-detection and streaming execution
//! (`claude`, `codex`, `gemini`).

use serde::{Deserialize, Serialize};

/// A locally installed AI CLI that Reflect can invoke on the user's behalf.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "kebab-case")]
pub enum LocalCliProvider {
    ClaudeCode,
    Codex,
    GeminiCli,
}

/// Detection result for one local AI CLI binary and its auth state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LocalCliStatus {
    pub provider: LocalCliProvider,
    pub installed: bool,
    pub authenticated: bool,
    pub binary_path: Option<String>,
    /// Non-secret display label (e.g. `"claude.ai"`, `"ChatGPT"`, `"Google OAuth"`, `"API key"`).
    pub auth_method: Option<String>,
    /// Non-secret plan / subscription label (e.g. `"Claude Max"`, `"Claude Pro"`, `"ChatGPT"`).
    pub subscription_label: Option<String>,
    /// Discovered model slugs (e.g. from `~/.codex/models_cache.json` for Codex; empty otherwise).
    pub models: Vec<String>,
}

/// Binary attachment forwarded to a local AI CLI invocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LocalCliAttachment {
    pub media_type: String,
    pub data_base64: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filename: Option<String>,
}

/// Arguments for a single streaming local AI CLI invocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LocalCliRunRequest {
    pub request_id: String,
    pub provider: LocalCliProvider,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system_prompt: Option<String>,
    pub prompt: String,
    #[serde(default)]
    pub attachments: Vec<LocalCliAttachment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
}

/// Final text and token usage returned by `local_cli_run`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LocalCliRunResult {
    pub text: String,
    pub input_tokens: Option<u32>,
    pub output_tokens: Option<u32>,
}

/// Streamed lifecycle event emitted on [`crate::events::EventName::LocalCliEvent`]
/// (`"local-cli:event"`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LocalCliStreamEvent {
    TextDelta {
        request_id: String,
        delta: String,
    },
    Done {
        request_id: String,
        text: String,
        input_tokens: Option<u32>,
        output_tokens: Option<u32>,
    },
    Error {
        request_id: String,
        /// One of `"auth"`, `"not_found"`, `"timeout"`, `"cancelled"`,
        /// `"unsupported"`, or `"process"`.
        kind: String,
        message: String,
    },
}

#[cfg(test)]
mod tests {
    use super::{
        LocalCliAttachment, LocalCliProvider, LocalCliRunRequest, LocalCliStatus,
        LocalCliStreamEvent,
    };

    #[test]
    fn provider_serializes_kebab_case() {
        assert_eq!(
            serde_json::to_string(&LocalCliProvider::ClaudeCode).unwrap(),
            r#""claude-code""#
        );
        assert_eq!(
            serde_json::to_string(&LocalCliProvider::Codex).unwrap(),
            r#""codex""#
        );
        assert_eq!(
            serde_json::to_string(&LocalCliProvider::GeminiCli).unwrap(),
            r#""gemini-cli""#
        );
    }

    #[test]
    fn stream_events_serialize_with_camel_case_tag_and_fields() {
        let delta = serde_json::to_value(LocalCliStreamEvent::TextDelta {
            request_id: "req-1".into(),
            delta: "hello".into(),
        })
        .unwrap();
        assert_eq!(
            delta,
            serde_json::json!({
                "type": "textDelta",
                "requestId": "req-1",
                "delta": "hello",
            })
        );

        let done = serde_json::to_value(LocalCliStreamEvent::Done {
            request_id: "req-1".into(),
            text: "hello".into(),
            input_tokens: Some(10),
            output_tokens: None,
        })
        .unwrap();
        assert_eq!(
            done,
            serde_json::json!({
                "type": "done",
                "requestId": "req-1",
                "text": "hello",
                "inputTokens": 10,
                "outputTokens": null,
            })
        );

        let err = serde_json::to_value(LocalCliStreamEvent::Error {
            request_id: "req-1".into(),
            kind: "auth".into(),
            message: "Please sign in".into(),
        })
        .unwrap();
        assert_eq!(
            err,
            serde_json::json!({
                "type": "error",
                "requestId": "req-1",
                "kind": "auth",
                "message": "Please sign in",
            })
        );
    }

    #[test]
    fn run_request_defaults_optional_fields() {
        let req: LocalCliRunRequest =
            serde_json::from_str(r#"{"requestId":"r1","provider":"codex","prompt":"hi"}"#).unwrap();
        assert_eq!(req.request_id, "r1");
        assert_eq!(req.provider, LocalCliProvider::Codex);
        assert_eq!(req.model, None);
        assert_eq!(req.system_prompt, None);
        assert!(req.attachments.is_empty());
        assert_eq!(req.timeout_ms, None);

        let status = LocalCliStatus {
            provider: LocalCliProvider::ClaudeCode,
            installed: true,
            authenticated: true,
            binary_path: Some("/opt/homebrew/bin/claude".into()),
            auth_method: Some("claude.ai".into()),
            subscription_label: Some("Claude Max".into()),
            models: Vec::new(),
        };
        let status_json = serde_json::to_value(&status).unwrap();
        assert_eq!(status_json["binaryPath"], "/opt/homebrew/bin/claude");
        assert_eq!(status_json["subscriptionLabel"], "Claude Max");

        let attachment = LocalCliAttachment {
            media_type: "image/png".into(),
            data_base64: "AQID".into(),
            filename: None,
        };
        let attachment_json = serde_json::to_value(&attachment).unwrap();
        assert!(attachment_json.get("filename").is_none());
    }
}
