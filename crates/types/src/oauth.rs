//! The OAuth loopback listener command results.

use serde::Serialize;

#[derive(Serialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct OauthLoopbackStarted {
    pub attempt_id: String,
    pub port: u16,
}
