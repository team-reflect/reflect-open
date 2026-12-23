//! The link preview page fetch result.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreviewHtml {
    pub html: String,
    pub final_url: String,
}
