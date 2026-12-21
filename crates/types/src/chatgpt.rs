//! The Sign in with ChatGPT command results.

use serde::Serialize;

/// A started sign-in: the attempt to finish and the page to open.
#[derive(Serialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ChatGptSignInStarted {
    pub attempt_id: String,
    pub url: String,
}

/// The account a sign-in connected.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ChatGptAccount {
    pub email: String,
    pub name: String,
    /// Whether the user granted plan use (`chatgpt.tokens.use.direct`).
    pub plan_enabled: bool,
}

/// A valid access token and whether it may use the plan.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ChatGptToken {
    pub access_token: String,
    pub plan_enabled: bool,
}

/// One model the account lists.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ChatGptModel {
    pub id: String,
    pub label: String,
}
