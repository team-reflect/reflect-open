use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub type Extra = serde_json::Map<String, serde_json::Value>;

/// Where a note lives.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Place {
    LocalDisk,
    Cloud,
    #[serde(rename = "x:other")]
    Other,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    /// The path.
    ///
    /// Relative to the root.
    pub note_path: String,
    pub size_bytes: u64,
    pub score: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#default: Option<bool>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub places: BTreeMap<String, Place>,
    #[serde(skip)]
    pub cached: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    /// A new or changed note.
    NoteSaved {
        new_note: Note,
        parent: Option<String>,
    },
    AllGone,
}
