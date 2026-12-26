//! The Reflect Classic import's result and progress.

use serde::Serialize;

/// Summary returned to the settings UI after an import completes.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphImportSummary {
    /// Export files newly written to the open graph.
    pub imported_files: usize,
    /// Export files already present with identical bytes, left untouched.
    pub skipped_files: usize,
    /// Remote attachments now stored locally under `assets/` (whether newly
    /// written or already present from an earlier import).
    pub downloaded_assets: usize,
    /// Remote attachments that are gone or kept failing to download, and that
    /// imported notes still link. One saved by an earlier import is not counted.
    pub failed_asset_downloads: usize,
    /// The notes that link those attachments, most missing attachments first.
    pub notes_missing_assets: Vec<NoteMissingAssets>,
    /// Export files written under a `-2`-style suffixed name because their own
    /// name is held by a differing existing file — a genuine same-name file,
    /// or one the filesystem merely aliases to the same path
    /// (case-insensitive APFS folds `Füße.md`/`füsse.md`/`füße.md` together;
    /// the Reflect Classic export keeps them distinct notes). Renamed assets have the
    /// imported notes' `assets/…` links rewritten to the suffixed name.
    pub renamed_files: usize,
    /// Existing daily notes that gained the imported entry's body: the day
    /// already had a note with different content, so the import appends
    /// rather than duplicating the day under a suffixed name.
    pub merged_files: usize,
    /// Graph-relative paths written to the open graph (new files and merged
    /// daily notes).
    pub changed_paths: Vec<String>,
}

/// Summary returned after another try at an import's missing attachments.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingAssetsSummary {
    /// Attachments now stored locally under `assets/`.
    pub downloaded_assets: usize,
    /// The notes that still miss attachments, most missing attachments first.
    pub notes_missing_assets: Vec<NoteMissingAssets>,
    /// The requested paths that hold no note: it was deleted, or it moved
    /// before its links were updated.
    pub notes_not_found: Vec<String>,
    /// Graph-relative paths written to the open graph.
    pub changed_paths: Vec<String>,
}

/// An imported note that still links attachments that failed to download.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMissingAssets {
    /// The note's graph-relative path after any rename or merge.
    pub path: String,
    /// Its missing attachments, each as the SHA-256 of its remote URL (the URL
    /// holds the attachment's access key). Notes can share an attachment.
    pub assets: Vec<String>,
}

/// Which phase of the import a progress tick belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GraphImportStage {
    /// Long remote downloads first.
    Downloading,
    /// Then fast local writes.
    Writing,
}

/// Progress of the running import, emitted to the frontend as
/// `import:progress` events.
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphImportProgress {
    pub stage: GraphImportStage,
    pub done: usize,
    pub total: usize,
    /// Bytes received so far, so a large file still shows movement. Zero while
    /// writing.
    pub downloaded_bytes: u64,
    /// Downloads that failed and are being tried again. Zero while writing.
    pub retrying: usize,
}
