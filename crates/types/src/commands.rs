//! The command table: every command the frontend calls through the Rust core,
//! the desktop shell or the Swift shell, with its arguments and result.

#[allow(unused_imports)]
use crate::*;

/// Calls `$callback!` with the command table.
///
/// A `CoreCommands` row names a `Core` method; `.await` marks an async method and
/// `infallible` one that returns its value without `AppResult`. An
/// `IndexWriteCommands` or `IndexReadCommands` row names a method of
/// `reflect_index::IndexCommands`. A `DesktopCommands`
/// row names a Tauri command after its `[module]` and lists only the arguments
/// the frontend sends. A `ShellCommands` row maps a Swift shell command name to an
/// identifier.
#[macro_export]
macro_rules! commands {
    ($callback:ident) => {
        $callback! {
            CoreCommands {
                settings_load() -> serde_json::Map<String, serde_json::Value>,
                settings_save(settings: serde_json::Map<String, serde_json::Value>) -> (),
                recent_graphs() -> Vec<RecentGraph>,
                forget_recent(root: String) -> (),
                secret_set(name: String, value: String).await -> (),
                secret_get(name: String).await -> Option<String>,
                secret_delete(name: String).await -> (),
                background_task_begin() infallible -> Option<String>,
                background_task_end(token: String) infallible -> (),
                mobile_storage().await -> MobileStorageInfo,
                mobile_storage_local() -> String,
                icloud_download_pending(root: String, notes_only: bool).await -> u32,
                icloud_pending_count(root: String, notes_only: bool).await -> u32,
                icloud_first_pending(root: String).await -> Option<String>,
                icloud_request_downloads(paths: Vec<String>).await -> u32,
                icloud_status().await -> IcloudStatus,
                icloud_adopt_graph(generation: u64).await -> String,
                icloud_conflicts_scan(generation: u64, skip_paths: Vec<String>, ingested_paths: Vec<String>, record_baseline: bool, scope: SweepScope).await -> IcloudSweepOutcome,
                icloud_watch_start(root: String).await -> (),
                icloud_watch_stop() -> (),
                contacts_authorization_status().await -> ContactsAuthorization,
                contacts_request_access().await -> bool,
                contacts_lookup_by_email(email: String).await -> Vec<ContactMatch>,
                contacts_lookup_by_name(name: String).await -> Vec<ContactMatch>,
                capture_host_register() -> (),
                capture_inbox_list(generation: u64) -> Vec<FileMeta>,
                capture_inbox_spool(name: String, json: String, generation: u64) -> (),
                capture_inbox_read(name: String, generation: u64) -> String,
                capture_inbox_remove(name: String, generation: u64) -> (),
                capture_inbox_reject(name: String, generation: u64) -> (),
                capture_shared_inbox_relay(generation: u64).await -> u32,
                capture_quick_note_defaults_write(parent: String).await -> (),
                capture_screenshot_promote(spool_name: String, asset_path: String, max_dim: u32, generation: u64) -> (),
                capture_link_preview(url: String).await -> Option<String>,
                capture_meta_fetch(url: String).await -> String,
                capture_oembed_fetch(url: String).await -> String,
                link_preview_fetch_html(url: String).await -> LinkPreviewHtml,
                link_preview_fetch_icon(url: String).await -> String,
                chatgpt_sign_in_start(config_id: String, force_consent: bool, redirect: Option<String>).await -> ChatGptSignInStarted,
                chatgpt_sign_in_finish(attempt_id: String).await -> ChatGptAccount,
                chatgpt_sign_in_cancel(attempt_id: String) infallible -> (),
                chatgpt_access_token(config_id: String, rejected: Option<String>).await -> ChatGptToken,
                chatgpt_models(config_id: String).await -> Vec<ChatGptModel>,
                chatgpt_remove(config_id: String).await -> (),
                embed_status() -> EmbedStatus,
                embed_ensure().await -> EmbedStatus,
                embed_unload() -> (),
                embed_model_downloaded().await -> bool,
                embed_query(text: String).await -> Vec<f32>,
                embed_note_chunks(path: String, chunks: Vec<ChunkToEmbed>, generation: u64).await -> u32,
                watch_start() -> (),
                watch_stop() -> (),
                index_open() -> u64,
                index_reconcile_scan(generation: u64).await -> ReconcileScan,
                note_move_indexed(request: NoteMoveRequest, generation: u64) -> (),
                git_status(generation: u64).await -> GitStatus,
                git_setup(remote_url: Option<String>, branch: Option<String>, generation: u64).await -> GitStatus,
                git_disconnect(generation: u64).await -> GitStatus,
                git_clone(url: String, path: String, credential: Option<GitCredential>).await -> (),
                git_commit_all(message: String, generation: u64).await -> CommitOutcome,
                git_fetch(credential: Option<GitCredential>, generation: u64).await -> RemoteDelta,
                git_remote_head(url: Option<String>, credential: Option<GitCredential>, generation: u64).await -> RemoteTip,
                git_pull(message: String, generation: u64).await -> PullOutcome,
                git_push(credential: Option<GitCredential>, generation: u64).await -> PushOutcome,
                git_note_history(path: String, after: Option<String>, limit: u32, generation: u64).await -> NoteHistoryPage,
                git_note_revision(oid: String, path: String, generation: u64).await -> String,
                graph_create(path: String) -> GraphInfo,
                graph_import_reflect_v1_zip(path: String, generation: u64).await -> GraphImportSummary,
                graph_import_cancel() infallible -> (),
                graph_open(path: String) -> GraphInfo,
                graph_delete(generation: u64) -> (),
                note_read(path: String, generation: Option<u64>).await -> NoteRead,
                note_read_local(path: String, generation: Option<u64>).await -> LocalNoteRead,
                note_write(path: String, contents: String, generation: u64, check_contents: Option<bool>, expected_contents: Option<String>, reject_mismatch: Option<bool>) -> NoteWriteOutcome,
                note_create(path: String, contents: String, generation: u64) -> NoteCreateOutcome,
                note_exists(path: String) -> bool,
                note_delete(path: String, generation: u64) -> (),
                asset_write(path: String, contents_base64: String, generation: u64) -> (),
                asset_read(path: String, generation: u64) -> String,
                asset_open(path: String, generation: u64) -> (),
                asset_reveal(path: String, generation: u64) -> (),
                audio_memo_delete(path: String, generation: u64) -> (),
                transcript_cache_read(name: String, generation: u64) -> String,
                transcript_cache_write(name: String, contents: String, generation: u64) -> (),
                dir_list(dir: String, generation: u64) -> Vec<FileMeta>,
                list_files(generation: Option<u64>).await -> Vec<FileMeta>,
                list_attachments(generation: Option<u64>).await -> Vec<FileMeta>,
                vault_scan_stats(generation: Option<u64>) -> VaultScanStats,
                asset_upload_begin(generation: u64) -> String,
                asset_upload_commit(id: String, desired_name: String, generation: u64) -> String,
                asset_upload_commit_path(id: String, path: String, generation: u64) -> (),
                asset_upload_abort(id: String) -> (),
                asset_import(source_path: String, desired_name: String, generation: u64).await -> String,
                audio_memo_import(source_path: String, path: String, generation: u64).await -> (),
                x_archive_write(generation: u64, value: serde_json::Value).await -> (),
                x_archive_resolve(generation: u64, post_id: String).await -> Option<serde_json::Value>,
                x_archive_owners(asset_path: String, generation: Option<u64>).await -> Vec<String>,
                x_syndication_fetch(post_id: String).await -> Option<serde_json::Value>,
            }
            IndexWriteCommands {
                index_apply(note: IndexedNote, generation: u64) -> IndexCommit,
                index_apply_batch(notes: Vec<IndexedNote>, generation: u64) -> IndexCommit,
                index_remove(path: String, generation: u64) -> IndexCommit,
                index_clear(generation: u64) -> IndexCommit,
                index_move(from: String, to: String, generation: u64, to_address: MovedNoteAddress) -> IndexCommit,
                index_touch(entries: Vec<IndexTouch>, generation: u64) -> IndexCommit,
                index_announce(seq: u64, paths: Option<Vec<String>>, generation: u64) -> (),
                index_meta_set(key: String, value: String, generation: u64) -> (),
                chat_message_save(conversation: ChatConversation, message: ChatMessageRow, generation: u64) -> (),
                chat_conversation_delete(id: String, generation: u64) -> (),
                note_visit_record(path: String, visited_ms: i64, generation: u64) -> (),
            }
            IndexReadCommands {
                index_meta_get(key: String) -> Option<String>,
                index_graph_stats(tag_limit: u32) -> GraphStats,
                index_note(path: String) -> Option<NoteRow>,
                index_pinned_notes() -> Vec<PinnedNoteRow>,
                index_templates() -> Vec<TemplateEntry>,
                index_file_facts(paths: Vec<String>) -> Vec<NoteFileFacts>,
                index_note_ids(paths: Vec<String>) -> Vec<NoteId>,
                index_random_note() -> Option<String>,
                index_resolve_target(target: String, daily_path: Option<String>, key: String) -> Option<String>,
                index_path_taken(path: String) -> bool,
                index_asset_owners(asset_paths: Vec<String>) -> Vec<String>,
                index_person_owners(email_keys: Vec<String>, tag_key: String) -> Vec<String>,
                index_embeddable_notes() -> Vec<EmbeddableNote>,
                index_note_count() -> u32,
                index_note_tags() -> Vec<TagFacet>,
                index_tasks(checked: Option<bool>, paths: Option<Vec<String>>) -> TaskRead,
                index_resolve_wiki(key: String) -> Option<String>,
                index_wiki_target_match(key: String) -> Option<WikiClaimMatch>,
                index_notes_by_path_key(path_key: String) -> Vec<String>,
                index_link_sources(target_key: String) -> Vec<String>,
                index_path_link_sources(target_path_key: String) -> Vec<String>,
                index_wiki_address_note(path: String) -> Option<WikiTitleCandidate>,
                index_backlinks(path: String) -> Vec<Backlink>,
                index_backlink_page(path: String, limit: i64, cursor: Option<BacklinkSourceCursor>) -> BacklinkPage,
                index_suggest_tags(tag_key: String, limit: u32) -> Vec<TagFacet>,
                index_wiki_candidates(key: String) -> WikiCandidates,
                index_wiki_key_winners(keys: Vec<String>) -> Vec<WikiKeyWinner>,
                index_wiki_winning_aliases(paths: Vec<String>) -> Vec<WikiWinningAlias>,
                index_note_privacy(paths: Vec<String>) -> Vec<NotePrivacy>,
                embed_related_chunks(path: String, seed_limit: u32, candidates: u32) -> Vec<Vec<ChunkHit>>,
                embed_semantic_chunks(vector: Vec<f32>, candidates: u32) -> Vec<ChunkHit>,
                index_search(request: SearchRequest) -> Vec<SearchHitRow>,
                index_daily_dates(start: String, end: String) -> Vec<String>,
                index_daily_notes(start: String, end: String, limit: u32) -> Vec<DailyNoteRow>,
                chat_conversations(limit: u32) -> Vec<ChatConversation>,
                chat_messages(conversation_id: String) -> Vec<ChatMessageRow>,
                index_visited_notes(limit: u32) -> Vec<VisitedNote>,
            }
            DesktopCommands {
                [skill] skill_status() -> AgentSkillStatus,
                [skill] skill_install(generation: u64) -> AgentSkillStatus,
                [skill] skill_uninstall(generation: u64) -> AgentSkillStatus,
                [menu] menu_install_paste_and_match_style() -> (),
                [quit] quit_confirm() -> (),
                [quit] flush_windows() -> (),
                [windows] open_note_window(deep_link: String) -> (),
                [windows] window_bootstrap() -> WindowBootstrap,
                [windows] close_note_windows() -> (),
                [windows] reveal_main_window() -> (),
                [windows] focus_main_window() -> (),
                [devtools] toggle_devtools() -> (),
                [logging] reveal_logs() -> (),
                [calendar] calendar_authorization_status() -> CalendarAuthorizationStatus,
                [calendar] calendar_request_access() -> bool,
                [calendar] calendar_list_calendars() -> Vec<CalendarInfo>,
                [calendar] calendar_list_events(start: f64, end: f64, calendar_ids: Vec<String>) -> Vec<CalendarEvent>,
            }
            ShellCommands {
                "plugin:recording|start_recording" => recording_start(request: StartRecordingOptions) -> RecordingSessionStart,
                "plugin:recording|stop_recording" => recording_stop() -> RecordingStopResponse,
                "plugin:recording|cancel_recording" => recording_cancel() -> (),
                "plugin:recording|recording_status" => recording_status() -> RecordingStatus,
                "plugin:recording|list_staged" => recording_list_staged() -> StagedRecordingList,
                "plugin:recording|delete_staged" => recording_delete_staged(request: StagedRecordingPath) -> (),
                "plugin:recording|actions_ready" => recording_actions_ready() -> (),
                "plugin:recording|action_performed" => recording_action_performed() -> (),
                "plugin:web-auth|start" => web_auth_start(payload: WebAuthOptions) -> WebAuthCallback,
                "plugin:mobile-haptics|impact_light" => haptics_impact_light() -> (),
                "plugin:network|status" => network_status() -> NetworkStatus,
                "plugin:mobile-dialog|confirm" => dialog_confirm(title: String, message: String, confirm: String, cancel: String, destructive: bool) -> bool,
                "plugin:screen|keep_awake" => screen_keep_awake(keep_awake: bool) -> (),
                "plugin:app-store|get_environment" => app_store_get_environment() -> AppStoreEnvironmentReply,
                "plugin:app-store|sync" => app_store_sync() -> (),
                "plugin:app-store|present_offer_code_redeem_sheet" => app_store_present_offer_code_redeem_sheet() -> (),
                "plugin:app-store|request_review" => app_store_request_review() -> (),
                "plugin:iap|get_products" => iap_get_products(payload: IapProductsQuery) -> IapProducts,
                "plugin:iap|purchase" => iap_purchase(payload: IapProductQuery) -> (),
                "plugin:iap|get_product_status" => iap_get_product_status(payload: IapProductQuery) -> IapProductStatus,
                "host.log" => host_log(level: HostLogLevel, message: String) -> (),
                "host.open_url" => host_open_url(url: String) -> (),
                "host.share_logs" => host_share_logs() -> (),
            }
        }
    };
}

/// Defines one module per command with its `Args` and `Result`.
macro_rules! define_commands {
    (
        CoreCommands { $( $method:ident ( $( $arg:ident : $ty:ty ),* ) $( . $await:tt )? $( $infallible:ident )? -> $ret:ty ),* $(,)? }
        IndexWriteCommands { $( $write:ident ( $( $write_arg:ident : $write_ty:ty ),* ) -> $write_ret:ty ),* $(,)? }
        IndexReadCommands { $( $read:ident ( $( $read_arg:ident : $read_ty:ty ),* ) -> $read_ret:ty ),* $(,)? }
        DesktopCommands { $( $desktop:tt )* }
        ShellCommands { $( $shell:tt )* }
    ) => {
        $( define_commands!(@one $method ( $( $arg : $ty ),* ) -> $ret); )*
        $( define_commands!(@one $write ( $( $write_arg : $write_ty ),* ) -> $write_ret); )*
        $( define_commands!(@one $read ( $( $read_arg : $read_ty ),* ) -> $read_ret); )*
    };
    (@one $method:ident ( $( $arg:ident : $ty:ty ),* ) -> $ret:ty) => {
        #[allow(non_camel_case_types)]
        pub mod $method {
            #[allow(unused_imports)]
            use super::*;

            /// The command's arguments.
            #[derive(serde::Deserialize)]
            #[serde(rename_all = "camelCase")]
            pub struct Args {
                $( pub $arg: $ty, )*
            }

            /// The command's result.
            pub type Result = $ret;
        }
    };
}

commands!(define_commands);

/// The arguments of `asset_read_binary`, a command with a binary reply. The
/// table holds JSON commands only.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetReadBinaryArgs {
    pub path: String,
    pub generation: u64,
}
