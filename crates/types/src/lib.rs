//! Types that cross the Rust / TypeScript / Swift boundary, shared by every
//! Rust crate, and the command table.
//!
//! Nothing here depends on Tauri or on a platform. The serde shapes are the
//! wire contract: `pnpm gen:types` (the `codegen` feature) generates
//! `@reflect/types` and the `TypesShared` Swift module from them.

mod calendar;
mod capture;
mod change;
// Only TypeScript and Swift use the chrome protocol and the Swift shell types.
#[cfg(feature = "codegen")]
mod chrome;
pub mod commands;
mod contacts;
mod embed;
mod error;
pub mod events;
mod ffi;
mod file_meta;
mod git;
mod graph;
mod icloud;
mod import;
mod index;
mod index_read;
mod link_preview;
mod local_cli;
mod settings;
#[cfg(feature = "codegen")]
mod shell;
mod skill;

pub use calendar::{
    CalendarAttendee, CalendarAttendeeStatus, CalendarAuthorizationStatus, CalendarAvailability,
    CalendarEvent, CalendarInfo,
};
pub use capture::{
    APP_GROUP_KEY, CAPTURE_POINTER_PATH, CaptureAck, CaptureErrorCode, CapturePointer,
    CaptureSource, CaptureWireMessage, GRAPH_INBOX_DIR, INBOX_SPOOL_MAX_BYTES, LinkCaptureEnvelope,
    QUICK_NOTE_DEFAULTS_FILE, QuickNoteDefaultsFile, SHARED_ENVELOPE_MAX_BYTES, SHARED_INBOX_DIR,
    SHARED_SCREENSHOT_MAX_BYTES, TextCaptureEnvelope, TextCaptureKind, TextCaptureSource,
};
pub use change::{ChangeKind, FileChange};
#[cfg(feature = "codegen")]
pub use chrome::*;
pub use contacts::{ContactMatch, ContactsAuthorization};
pub use embed::{EmbedProgress, EmbedStatus};
pub use error::{AppError, AppResult};
pub use ffi::{AssetResolveReply, ByteRange, CoreStartConfig};
pub use file_meta::FileMeta;
pub use git::{
    ChangedFile, CommitOutcome, GitCredential, GitStatus, MergeKind, PullOutcome, PushOutcome,
    RemoteDelta, RemoteTip, SkippedFile,
};
pub use graph::{
    GraphInfo, LocalNoteRead, NoteCreateOutcome, NoteRead, NoteWriteOutcome, RecentGraph,
    VaultScanStats, WindowBootstrap,
};
pub use icloud::{IcloudStatus, IcloudSweepOutcome, MobileStorageInfo, SweepScope};
pub use import::{GraphImportProgress, GraphImportStage, GraphImportSummary};
pub use index::{
    ChatConversation, ChatMessageRow, ChunkToEmbed, EmbeddedChunk, IndexCommit, IndexTouch,
    IndexedAlias, IndexedClaim, IndexedEmail, IndexedLink, IndexedNote, IndexedTag, IndexedTask,
    LinkKind, MovedNoteAddress, NoteKind, NoteMoveRequest, ReconcileScan, ScanCandidate,
    ScanOrphan,
};
pub use index_read::{
    Backlink, BacklinkPage, BacklinkSource, BacklinkSourceCursor, ChunkHash, ChunkHit,
    DailyNoteRow, EmbeddableNote, GraphStats, NoteFileFacts, NoteId, NoteListEntry, NotePrivacy,
    NoteRow, NoteTasks, PinnedNoteRow, RecentNoteRow, SearchHitRow, SearchRequest, TagFacet,
    TaskRead, TaskRow, TemplateEntry, VisitedNote, WikiAliasCandidate, WikiCandidates,
    WikiClaimMatch, WikiKeyWinner, WikiTitleCandidate, WikiWinningAlias,
};
pub use link_preview::LinkPreviewHtml;
pub use local_cli::{
    LocalCliAttachment, LocalCliProvider, LocalCliRunRequest, LocalCliRunResult, LocalCliStatus,
    LocalCliStreamEvent,
};
pub use settings::SettingsDoc;
#[cfg(feature = "codegen")]
pub use shell::*;
pub use skill::{AgentSkillInstallState, AgentSkillStatus};
