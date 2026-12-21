use std::cell::RefCell;
use std::fs;
use std::panic::AssertUnwindSafe;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, SystemTime};

use git2::{ObjectFormat, RefFormat, Repository, RepositoryInitOptions};
use reflect_types::{AppError, CommitOutcome, MergeKind};
use tempfile::tempdir;

use super::commit::commit_all;
use super::fault::{self, Fault, FaultPoint};
use super::maintenance::{maintain, repack, with_object_read};
use super::merge::merge_remote;
use super::remote::{fetch, push, remote_head};
use super::test_support::{
    Fixture, copy_note, fixture, fixture_with, head_blob, head_message, head_tree_paths, read,
    remote_blob, scaffold_graph, second_device, write,
};
use super::{MAX_FILE_BYTES, pull_all, setup, status};

#[test]
fn setup_initializes_main_and_origin() {
    let dir = tempdir().unwrap();
    let url = "https://example.com/backup.git";

    let status = setup(dir.path(), Some(url.to_string()), None).unwrap();

    assert!(status.initialized);
    assert_eq!(status.branch.as_deref(), Some("main"));
    assert_eq!(status.remote_url.as_deref(), Some(url));
}

#[test]
fn setup_creates_graph_gitignore_defaults_when_missing() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("graph");
    fs::create_dir_all(&root).unwrap();

    setup(&root, None, None).unwrap();

    let gitignore = read(&root, ".gitignore");
    assert!(gitignore.contains("/.reflect/"));
    assert!(gitignore.contains(".DS_Store"));
    assert!(gitignore.contains("Thumbs.db"));
    assert!(gitignore.contains("*.swp"));
}

#[test]
fn commit_excludes_reflect_and_skips_when_clean() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");

    let first = commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(first.committed);
    assert!(first.sha.is_some());

    let paths = head_tree_paths(root);
    assert!(paths.contains(&"notes/a.md".to_string()));
    assert!(paths.contains(&".gitignore".to_string()));
    assert!(
        !paths.iter().any(|path| path.starts_with(".reflect")),
        ".reflect/ leaked into backup: {paths:?}"
    );

    let second = commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(!second.committed, "clean tree must not produce a commit");
}

#[test]
fn commit_describes_single_note_changes() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    write(root, "notes/project-atlas.md", "# Project Atlas\n");
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Add Project Atlas");

    write(
        root,
        "notes/project-atlas.md",
        "# Project Atlas\n\nNext step\n",
    );
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Update Project Atlas");

    fs::remove_file(root.join("notes/project-atlas.md")).unwrap();
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Delete Project Atlas");
}

#[test]
fn commit_uses_authored_note_subjects() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    write(
        root,
        "notes/01arz3ndektsv4rrffq69g5fav.md",
        "---\ntitle: \"Project #1\"\n---\n# Ignored H1\n",
    );
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Add Project #1");

    write(
        root,
        "notes/01arz3ndektsv4rrffq69g5fav.md",
        "# Launch Review\n\n- agenda\n",
    );
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Update Launch Review");

    fs::remove_file(root.join("notes/01arz3ndektsv4rrffq69g5fav.md")).unwrap();
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Delete Launch Review");
}

#[test]
fn commit_describes_note_renames() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    write(
        root,
        "notes/original.md",
        "# Original Name\n\n- stable body line one\n- stable body line two\n- stable body line three\n",
    );
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();

    fs::remove_file(root.join("notes/original.md")).unwrap();
    write(
        root,
        "notes/renamed.md",
        "# Renamed Name\n\n- stable body line one\n- stable body line two\n- stable body line three\n",
    );
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Rename Original Name to Renamed Name");
}

#[test]
fn commit_does_not_leak_private_authored_titles() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    write(
        root,
        "notes/private-project.md",
        "---\nprivate: true\ntitle: Secret Plan\n---\n# Secret Heading\n",
    );
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Add private note");
}

#[test]
fn commit_summarizes_note_batches() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    write(root, "daily/2026-06-23.md", "# Daily\n");
    write(root, "notes/project-atlas.md", "# Project Atlas\n");
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Add 2 notes");

    write(root, "daily/2026-06-23.md", "# Daily\n\n- one\n");
    write(
        root,
        "notes/project-atlas.md",
        "# Project Atlas\n\nNext step\n",
    );
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Update 2 notes");
}

#[test]
fn commit_mentions_note_and_attachment_batches() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    write(root, "notes/capture.md", "# Capture\n");
    write(root, "assets/screenshot.png", "not really a png\n");
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Add 1 note and 1 attachment");
}

#[test]
fn commit_describes_mixed_note_and_file_batches_by_action() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    write(root, "notes/capture.md", "# Capture\n");
    write(root, "books/book.json", "{}\n");
    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Add 1 note and 1 file");
}

#[test]
fn commit_falls_back_for_metadata_only_changes() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    commit_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert_eq!(head_message(root), "Update notes");
}

#[test]
fn commit_records_deletions() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/gone.md", "# Gone\n");
    commit_all(root, "add", MAX_FILE_BYTES).unwrap();

    fs::remove_file(root.join("notes/gone.md")).unwrap();
    let outcome = commit_all(root, "delete", MAX_FILE_BYTES).unwrap();
    assert!(outcome.committed);
    assert!(!head_tree_paths(root).contains(&"notes/gone.md".to_string()));
}

#[test]
fn a_touched_file_is_hashed_once() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "add", MAX_FILE_BYTES).unwrap();
    let touched = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    fs::File::options()
        .write(true)
        .open(root.join("notes/a.md"))
        .unwrap()
        .set_modified(touched)
        .unwrap();

    let outcome = commit_all(root, "touched", MAX_FILE_BYTES).unwrap();

    assert!(!outcome.committed);
    let index = Repository::open(root).unwrap().index().unwrap();
    let entry = index.get_path(Path::new("notes/a.md"), 0).unwrap();
    assert_eq!(entry.mtime.seconds(), 1_700_000_000);
}

#[cfg(target_os = "macos")]
#[test]
fn a_case_only_rename_keeps_the_tracked_spelling() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/foo.md", "# Foo\n");
    commit_all(root, "add", MAX_FILE_BYTES).unwrap();
    fs::rename(root.join("notes/foo.md"), root.join("notes/Foo.md")).unwrap();

    let outcome = commit_all(root, "renamed", MAX_FILE_BYTES).unwrap();

    assert!(!outcome.committed);
    let paths = head_tree_paths(root);
    assert!(paths.contains(&"notes/foo.md".to_string()), "{paths:?}");
}

#[cfg(target_os = "macos")]
#[test]
fn a_failed_commit_keeps_the_tracked_spelling() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/foo.md", "# Foo\n");
    commit_all(root, "add", MAX_FILE_BYTES).unwrap();
    fs::rename(root.join("notes/foo.md"), root.join("notes/Foo.md")).unwrap();
    // An untracked nested repository fails the staging after the scan.
    Repository::init(root.join("nested")).unwrap();
    write(root, "nested/a.md", "# A\n");
    commit_all(root, "fails", MAX_FILE_BYTES).unwrap_err();
    fs::remove_dir_all(root.join("nested")).unwrap();

    let outcome = commit_all(root, "retry", MAX_FILE_BYTES).unwrap();

    assert!(!outcome.committed);
}

#[cfg(target_os = "macos")]
#[test]
fn a_case_only_rename_merges_with_an_edit_on_the_other_device() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/foo.md", "# Foo\n\none\n\ntwo\n\nthree\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();
    let root_b = second_device(&fixture);
    write(&root_b, "notes/foo.md", "# Foo\n\none\n\ntwo\n\nbravo\n");
    commit_all(&root_b, "b edit", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::rename(root_a.join("notes/foo.md"), root_a.join("notes/Foo.md")).unwrap();
    commit_all(root_a, "renamed", MAX_FILE_BYTES).unwrap();
    write(root_a, "notes/Foo.md", "# Foo\n\nalpha\n\ntwo\n\nthree\n");
    fetch(root_a, None).unwrap();
    pull_all(root_a, "a edit", MAX_FILE_BYTES).unwrap();

    let merged = head_blob(root_a, "notes/foo.md");
    assert!(merged.contains("alpha"), "{merged}");
    assert!(merged.contains("bravo"), "{merged}");
}

#[test]
fn tracked_reflect_entries_are_dropped_from_the_next_commit() {
    // A repository adopted from another tool already tracked the runtime
    // directory; the next commit must record its removal.
    let fixture = fixture();
    let root = &fixture.graph_a;
    {
        let repo = Repository::open(root).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(".reflect/index.sqlite")).unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = repo
            .signature()
            .unwrap_or_else(|_| git2::Signature::now("t", "t@t").unwrap());
        repo.commit(Some("HEAD"), &sig, &sig, "tracked .reflect", &tree, &[])
            .unwrap();
    }
    assert!(head_tree_paths(root).contains(&".reflect/index.sqlite".to_string()));

    write(root, "notes/a.md", "# A\n");
    let outcome = commit_all(root, "next", MAX_FILE_BYTES).unwrap();
    assert!(outcome.committed);
    let paths = head_tree_paths(root);
    assert!(
        !paths.iter().any(|path| path.starts_with(".reflect/")),
        "{paths:?}"
    );
    assert!(
        root.join(".reflect/index.sqlite").exists(),
        "only untracked, never deleted"
    );
}

#[test]
fn prestaged_oversized_file_is_withheld() {
    // Staged before it grew: the add-time guard never sees it again.
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "assets/big.bin", "small");
    commit_all(root, "small", MAX_FILE_BYTES).unwrap();
    {
        let repo = Repository::open(root).unwrap();
        let mut index = repo.index().unwrap();
        fs::write(root.join("assets/big.bin"), vec![0u8; 64]).unwrap();
        index.add_path(Path::new("assets/big.bin")).unwrap();
        index.write().unwrap();
    }
    let outcome = commit_all(root, "guarded", 32).unwrap();
    assert_eq!(outcome.skipped_large_files.len(), 1);
    assert_eq!(outcome.skipped_large_files[0].path, "assets/big.bin");
    // The tracked path keeps its committed blob: nothing new to commit, and
    // no deletion for other devices to pull.
    assert!(!outcome.committed);
    assert_eq!(head_blob(root, "assets/big.bin"), "small");
}

#[test]
fn prestaged_oversized_new_file_stays_out_of_the_commit() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    commit_all(root, "scaffold", MAX_FILE_BYTES).unwrap();
    {
        let repo = Repository::open(root).unwrap();
        let mut index = repo.index().unwrap();
        write(root, "assets/new.bin", "0123456789abcdef");
        index.add_path(Path::new("assets/new.bin")).unwrap();
        index.write().unwrap();
    }
    let outcome = commit_all(root, "guarded", 10).unwrap();
    assert_eq!(outcome.skipped_large_files[0].path, "assets/new.bin");
    assert!(!head_tree_paths(root).contains(&"assets/new.bin".to_string()));
}

#[test]
fn oversized_files_are_skipped_and_reported() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    // Commit the scaffold first: tracked-but-unchanged files (like the
    // .gitignore, larger than the tiny test threshold) must NOT be reported —
    // only files whose changes are actually being withheld.
    commit_all(root, "scaffold", MAX_FILE_BYTES).unwrap();

    write(root, "notes/small.md", "tiny\n");
    write(root, "assets/huge.bin", "0123456789abcdef");

    let outcome = commit_all(root, "guarded", 10).unwrap();
    assert!(outcome.committed);
    assert_eq!(
        outcome.skipped_large_files.len(),
        1,
        "{:?}",
        outcome.skipped_large_files
    );
    assert_eq!(outcome.skipped_large_files[0].path, "assets/huge.bin");

    let paths = head_tree_paths(root);
    assert!(paths.contains(&"notes/small.md".to_string()));
    assert!(!paths.contains(&"assets/huge.bin".to_string()));
}

#[test]
fn push_and_fetch_round_trip() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    let first = commit_all(root, "first", MAX_FILE_BYTES).unwrap();
    assert!(first.ahead >= 1, "{first:?}");

    let outcome = push(root, None).unwrap();
    assert!(outcome.pushed, "push failed: {outcome:?}");

    let delta = fetch(root, None).unwrap();
    assert_eq!(delta.ahead, 0);
    assert_eq!(delta.behind, 0);

    // The engine's skip condition: a clean no-op commit that is also not
    // ahead means there is nothing to push at all.
    let idle = commit_all(root, "noop", MAX_FILE_BYTES).unwrap();
    assert!(!idle.committed);
    assert_eq!(idle.ahead, 0);
}

#[test]
fn disconnect_drops_origin_but_keeps_history() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "first", MAX_FILE_BYTES).unwrap();
    push(root, None).unwrap();

    let after = super::disconnect(root).unwrap();
    assert!(after.initialized);
    assert!(after.remote_url.is_none());
    assert!(head_tree_paths(root).contains(&"notes/a.md".to_string()));

    // Idempotent, and reconnecting works.
    super::disconnect(root).unwrap();
    let reconnected = setup(root, Some(fixture.remote_url.clone()), None).unwrap();
    assert!(reconnected.remote_url.is_some());
}

#[test]
fn clone_restores_a_backup_into_an_empty_destination() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "first", MAX_FILE_BYTES).unwrap();
    push(root, None).unwrap();

    let target = fixture._dir.path().join("restored");
    super::remote::clone(&fixture.remote_url, &target, None).unwrap();
    assert_eq!(read(&target, "notes/a.md"), "# A\n");

    // A non-empty destination is refused — a restore must never overwrite.
    let occupied = fixture._dir.path().join("occupied");
    fs::create_dir_all(&occupied).unwrap();
    fs::write(occupied.join("keep.txt"), "existing").unwrap();
    assert!(super::remote::clone(&fixture.remote_url, &occupied, None).is_err());
}

#[test]
fn first_sync_against_an_empty_remote_pushes() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "first", MAX_FILE_BYTES).unwrap();

    // A new backup repo has no remote branch until this push creates it.
    let delta = fetch(root, None).unwrap();
    assert_eq!(delta.behind, 0);
    assert!(delta.ahead >= 1, "local commits count as ahead: {delta:?}");
    let merged = merge_remote(root).unwrap();
    assert!(matches!(merged.kind, MergeKind::UpToDate), "{merged:?}");
    assert!(push(root, None).unwrap().pushed);
}

#[test]
fn connecting_an_existing_backup_on_another_branch_pulls_its_history() {
    let dir = tempdir().unwrap();
    let bare = dir.path().join("remote.git");
    let mut opts = RepositoryInitOptions::new();
    opts.bare(true).initial_head("master").unwrap();
    Repository::init_opts(&bare, &opts).unwrap();
    let remote_url = bare.to_string_lossy().into_owned();

    // Seed the remote with existing history on `master` (the user's old repo).
    let seed = dir.path().join("seed");
    fs::create_dir_all(&seed).unwrap();
    let mut seed_opts = RepositoryInitOptions::new();
    seed_opts.initial_head("master").unwrap();
    Repository::init_opts(&seed, &seed_opts).unwrap();
    setup(&seed, Some(remote_url.clone()), None).unwrap();
    write(&seed, "notes/existing.md", "# Existing\n");
    commit_all(&seed, "seed", MAX_FILE_BYTES).unwrap();
    push(&seed, None).unwrap();

    // A fresh graph connects to it and aligns its branch to `master`.
    let root = dir.path().join("graph");
    scaffold_graph(&root);
    setup(&root, Some(remote_url), Some("master".to_string())).unwrap();
    assert_eq!(status(&root).unwrap().branch.as_deref(), Some("master"));

    // The local root commit and the remote history are unrelated.
    commit_all(&root, "local notes", MAX_FILE_BYTES).unwrap();
    fetch(&root, None).unwrap();
    let merged = merge_remote(&root).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(push(&root, None).unwrap().pushed);

    let paths = head_tree_paths(&root);
    assert!(
        paths.contains(&"notes/existing.md".to_string()),
        "{paths:?}"
    );
    assert!(paths.contains(&".gitignore".to_string()));
}

#[test]
fn aligning_onto_a_stale_local_branch_keeps_the_working_tree() {
    let fixture = fixture();
    let root = &fixture.graph_a;

    // History: commit 1, a stale local `master` pointing at it, then commit 2
    // on `main` with newer content.
    write(root, "notes/ours.md", "# Ours v1\n");
    commit_all(root, "v1", MAX_FILE_BYTES).unwrap();
    {
        let repo = Repository::open(root).unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        repo.branch("master", &head, false).unwrap();
    }
    write(root, "notes/ours.md", "# Ours v2\n");
    commit_all(root, "v2", MAX_FILE_BYTES).unwrap();

    setup(root, None, Some("master".to_string())).unwrap();
    assert_eq!(status(root).unwrap().branch.as_deref(), Some("master"));
    assert_eq!(read(root, "notes/ours.md"), "# Ours v2\n");
    assert!(head_tree_paths(root).contains(&"notes/ours.md".to_string()));

    let outcome = commit_all(root, "noop", MAX_FILE_BYTES).unwrap();
    assert!(!outcome.committed, "align must not desync tree and HEAD");
}

#[test]
fn non_fast_forward_push_is_rejected_as_data() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/a.md", "# A\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/b.md", "# B\n");
    commit_all(&root_b, "from b", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, "notes/c.md", "# C\n");
    commit_all(root_a, "from a", MAX_FILE_BYTES).unwrap();
    let rejected = push(root_a, None).unwrap();
    assert!(!rejected.pushed);
    assert!(
        rejected.non_fast_forward,
        "expected non-fast-forward, got: {rejected:?}"
    );

    let delta = fetch(root_a, None).unwrap();
    assert_eq!(delta.behind, 1);
    assert_eq!(delta.ahead, 1);
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert_eq!(
        merged
            .changed_files
            .iter()
            .map(|change| change.path.as_str())
            .collect::<Vec<_>>(),
        vec!["notes/b.md"],
    );
    assert!(
        merged.changed_files[0].modified_ms.is_some(),
        "upserts carry the written file's mtime: {merged:?}"
    );
    assert!(push(root_a, None).unwrap().pushed);
}

#[test]
fn conflicting_edits_merge_without_markers() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/shared.md", "# Shared\n\noriginal line\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/shared.md", "# Shared\n\nedited on bravo\n");
    commit_all(&root_b, "b edit", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, "notes/shared.md", "# Shared\n\nedited on alpha\n");
    commit_all(root_a, "a edit", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(merged.review_paths.is_empty(), "{merged:?}");
    assert!(
        merged
            .changed_files
            .iter()
            .any(|change| change.path == "notes/shared.md"),
        "{merged:?}"
    );

    let content = read(root_a, "notes/shared.md");
    assert_merged_without_markers(&content, &["alpha", "bravo"]);
    assert_eq!(head_blob(root_a, "notes/shared.md"), content);
    assert!(
        head_tree_paths(root_a)
            .iter()
            .all(|path| !path.contains("(conflict"))
    );

    let repo = Repository::open(root_a).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
    assert!(push(root_a, None).unwrap().pushed);

    fetch(&root_b, None).unwrap();
    let converged = merge_remote(&root_b).unwrap();
    assert!(
        matches!(converged.kind, MergeKind::FastForward),
        "{converged:?}"
    );
    assert_eq!(read(&root_b, "notes/shared.md"), content);
}

/// `content` carries no conflict markers and holds every word in `words`.
fn assert_merged_without_markers(content: &str, words: &[&str]) {
    for marker in ["<<<<<<<", "=======", ">>>>>>>"] {
        assert!(!content.contains(marker), "{content}");
    }
    for word in words {
        assert!(content.contains(word), "{word} is missing: {content}");
    }
}

#[test]
fn daily_append_on_two_devices_merges_by_union() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    let rel = "daily/2026-10-01.md";
    write(root_a, rel, "# 2026-10-01\n\n- morning\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, rel, "# 2026-10-01\n\n- morning\n- lunch on b\n");
    commit_all(&root_b, "b append", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, rel, "# 2026-10-01\n\n- morning\n- coffee on a\n");
    commit_all(root_a, "a append", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(merged.review_paths.is_empty(), "{merged:?}");

    let content = read(root_a, rel);
    assert!(
        content.starts_with("# 2026-10-01\n\n- morning\n"),
        "{content}"
    );
    assert_merged_without_markers(&content, &["- lunch on b\n", "- coffee on a\n"]);

    assert!(push(root_a, None).unwrap().pushed);
    fetch(&root_b, None).unwrap();
    merge_remote(&root_b).unwrap();
    assert_eq!(read(&root_b, rel), content);
}

#[test]
fn frontmatter_only_conflict_merges_keywise() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    let rel = "notes/tagged.md";
    write(root_a, rel, "---\ntitle: Tagged\n---\n# Tagged\n\nbody\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(
        &root_b,
        rel,
        "---\ntitle: Tagged\nstatus: draft\n---\n# Tagged\n\nbody\n",
    );
    commit_all(&root_b, "b header", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(
        root_a,
        rel,
        "---\ntitle: Tagged\nowner: alex\n---\n# Tagged\n\nbody\n",
    );
    commit_all(root_a, "a header", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");

    let content = read(root_a, rel);
    assert_merged_without_markers(
        &content,
        &["title: Tagged\n", "status: draft\n", "owner: alex\n"],
    );
    assert!(content.ends_with("---\n# Tagged\n\nbody\n"), "{content}");
    assert_eq!(content.matches("---\n").count(), 2, "{content}");
}

#[test]
fn both_devices_resolve_the_same_pair_to_the_same_bytes() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    let rel = "notes/shared.md";
    write(root_a, rel, "# Shared\n\noriginal line\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, rel, "# Shared\n\nrewritten on bravo\n");
    commit_all(&root_b, "b edit", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, rel, "# Shared\n\nchanged on alpha\n");
    commit_all(root_a, "a edit", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();

    // B fetches A's unpushed commit as its tracking branch, so each device
    // merges the mirror of the other's pair.
    {
        let repo_b = Repository::open(&root_b).unwrap();
        let mut remote = repo_b.remote_anonymous(&root_a.to_string_lossy()).unwrap();
        remote
            .fetch(&["+refs/heads/main:refs/remotes/origin/main"], None, None)
            .unwrap();
    }

    let merged_a = merge_remote(root_a).unwrap();
    let merged_b = merge_remote(&root_b).unwrap();
    assert!(matches!(merged_a.kind, MergeKind::Merged), "{merged_a:?}");
    assert!(matches!(merged_b.kind, MergeKind::Merged), "{merged_b:?}");

    let content = head_blob(root_a, rel);
    assert_eq!(head_blob(&root_b, rel), content);
    assert_eq!(read(&root_b, rel), content);
    assert_merged_without_markers(&content, &["alpha", "bravo"]);
}

#[test]
fn a_deletion_beside_an_append_is_reconciled_not_resurrected() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    let rel = "notes/list.md";
    let base = "a\nb\nc\n";
    let deleted = "a\nb\n";
    let appended = "a\nb\nc\nd\n";
    write(root_a, rel, base);
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, rel, appended);
    commit_all(&root_b, "b append", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, rel, deleted);
    commit_all(root_a, "a delete", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(merged.review_paths.is_empty(), "{merged:?}");

    let side = |content: &str, modified_ms| reflect_graph_io::conflict::ConflictSide {
        content: content.to_string(),
        modified_ms,
    };
    let expected = reflect_graph_io::conflict::ladder::resolve(
        reflect_graph_io::conflict::ladder::ConflictInput {
            base: Some(base),
            sides: (side(deleted, 1), side(appended, 2)),
            merge_loop_detected: false,
        },
    )
    .unwrap();
    let reflect_graph_io::conflict::Resolution::Reconciled { content: expected } = expected else {
        panic!("the ladder must reconcile this pair, not merge it exactly: {expected:?}");
    };
    let content = read(root_a, rel);
    assert_eq!(content, expected);
    assert_eq!(content, "a\nb\nd\n", "the deletion must stay deleted");
}

/// The one path in `paths` that starts with `prefix`.
fn copy_in(paths: &[String], prefix: &str) -> String {
    let found: Vec<&String> = paths.iter().filter(|p| p.starts_with(prefix)).collect();
    assert_eq!(found.len(), 1, "{prefix:?} in {paths:?}");
    found[0].clone()
}

fn commit_file(root: &Path, rel: &str, contents: &str, push_it: bool) {
    write(root, rel, contents);
    commit_all(root, "edit", MAX_FILE_BYTES).unwrap();
    if push_it {
        push(root, None).unwrap();
    }
}

/// A fixture whose remote holds `rel` = `base`, a second device `b` whose
/// edit `theirs` is pushed, and graph A holding the local edit `ours`,
/// fetched but not merged.
fn text_conflict_fixture(rel: &str, base: &str, ours: &str, theirs: &str) -> Fixture {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    commit_file(root_a, rel, base, true);
    let root_b = second_device(&fixture);
    commit_file(&root_b, rel, theirs, true);
    commit_file(root_a, rel, ours, false);
    fetch(root_a, None).unwrap();
    fixture
}

#[test]
fn a_json_conflict_keeps_both_copies() {
    let fixture = text_conflict_fixture(
        "assets/data.json",
        "{\n  \"x\": 0,\n  \"y\": 0\n}\n",
        "{\n  \"x\": 1,\n  \"y\": 0\n}\n",
        "{\n  \"x\": 2,\n  \"y\": 0\n}\n",
    );
    let root_a = &fixture.graph_a;
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");

    let copy = copy_in(&merged.review_paths, "assets/data (conflict ");
    let name = copy.strip_prefix("assets/data (conflict ").unwrap();
    let (stamp_hash, ext) = name.split_once(").").unwrap();
    assert_eq!(ext, "json");
    assert_eq!(stamp_hash.len(), "2026-10-16 08-05-31 a1b2c3d4".len());
    assert!(read(root_a, "assets/data.json").contains("\"x\": 1"));
    assert!(read(root_a, &copy).contains("\"x\": 2"));
    assert!(head_tree_paths(root_a).contains(&copy));
}

#[test]
fn a_text_conflict_that_diff3_merges_takes_the_merge() {
    let base = "one\ntwo\nthree\nfour\nfive\nsix\nseven\n";
    let fixture = text_conflict_fixture(
        "assets/log.txt",
        base,
        &base.replace("one", "ONE"),
        &base.replace("seven", "SEVEN"),
    );
    let root_a = &fixture.graph_a;
    let merged = merge_remote(root_a).unwrap();
    assert!(merged.review_paths.is_empty(), "{merged:?}");
    assert_eq!(
        read(root_a, "assets/log.txt"),
        "ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n"
    );
    assert!(
        head_tree_paths(root_a)
            .iter()
            .all(|path| !path.contains("(conflict"))
    );
}

#[test]
fn two_devices_name_the_same_copy() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    let rel = "assets/data.json";
    commit_file(root_a, rel, "{\"v\": 0}\n", true);
    let root_b = second_device(&fixture);
    let root_c = fixture._dir.path().join("graph-c");
    Repository::clone(&fixture.remote_url, &root_c).unwrap();
    commit_file(&root_c, rel, "{\"v\": 3}\n", true);
    commit_file(root_a, rel, "{\"v\": 1}\n", false);
    commit_file(&root_b, rel, "{\"v\": 1}\n", false);

    fetch(root_a, None).unwrap();
    fetch(&root_b, None).unwrap();
    let merged_a = merge_remote(root_a).unwrap();
    let merged_b = merge_remote(&root_b).unwrap();
    let copy = copy_in(&merged_a.review_paths, "assets/data (conflict ");
    assert_eq!(merged_b.review_paths, vec![copy.clone()]);
    assert_eq!(read(root_a, &copy), read(&root_b, &copy));

    push(root_a, None).unwrap();
    fetch(&root_b, None).unwrap();
    let synced = merge_remote(&root_b).unwrap();
    assert!(synced.review_paths.is_empty(), "{synced:?}");
    assert_eq!(read(&root_b, &copy), "{\"v\": 3}\n");
    assert_eq!(read(&root_b, rel), "{\"v\": 1}\n");
}

#[test]
fn edit_vs_delete_keeps_the_edit() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/keep.md", "# Keep\n\noriginal\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/keep.md", "# Keep\n\nedited on b\n");
    commit_all(&root_b, "b edit", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::remove_file(root_a.join("notes/keep.md")).unwrap();
    commit_all(root_a, "a delete", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(merged.review_paths.is_empty(), "{merged:?}");

    let content = read(root_a, "notes/keep.md");
    assert!(content.contains("edited on b"), "{content}");
    assert!(head_tree_paths(root_a).contains(&"notes/keep.md".to_string()));
}

#[test]
fn binary_conflict_keeps_both_copies() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    fs::write(root_a.join("assets/img.bin"), b"\x00base\x01").unwrap();
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    fs::write(root_b.join("assets/img.bin"), b"\x00from-b\x01").unwrap();
    commit_all(&root_b, "b image", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::write(root_a.join("assets/img.bin"), b"\x00from-a\x01").unwrap();
    commit_all(root_a, "a image", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(!merged.review_paths.is_empty(), "{merged:?}");

    assert_eq!(
        fs::read(root_a.join("assets/img.bin")).unwrap(),
        b"\x00from-a\x01"
    );
    let copy = copy_in(&merged.review_paths, "assets/img (conflict ");
    assert!(copy.ends_with(").bin"), "{copy}");
    assert_eq!(fs::read(root_a.join(&copy)).unwrap(), b"\x00from-b\x01");
    let paths = head_tree_paths(root_a);
    assert!(paths.contains(&"assets/img.bin".to_string()));
    assert!(paths.contains(&copy));
}

#[test]
fn merging_into_an_unborn_repo_adopts_the_remote_history() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/a.md", "# A\n");
    commit_all(root_a, "seed", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root = fixture._dir.path().join("fresh");
    scaffold_graph(&root);
    setup(&root, Some(fixture.remote_url.clone()), None).unwrap();
    fs::remove_file(root.join(".gitignore")).unwrap();
    fetch(&root, None).unwrap();

    let merged = merge_remote(&root).unwrap();
    assert!(matches!(merged.kind, MergeKind::FastForward), "{merged:?}");
    assert_eq!(read(&root, "notes/a.md"), "# A\n");
    let upsert = merged
        .changed_files
        .iter()
        .find(|change| change.path == "notes/a.md")
        .expect("the adopted file is reported for reindexing");
    assert!(upsert.modified_ms.is_some(), "{merged:?}");
    assert!(head_tree_paths(&root).contains(&"notes/a.md".to_string()));
}

#[test]
fn rename_rename_conflict_keeps_both_names_and_confirms_the_removal() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(
        root_a,
        "notes/orig.md",
        "# Original\n\nshared content that travels with the rename\n",
    );
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    fs::rename(
        root_b.join("notes/orig.md"),
        root_b.join("notes/renamed-b.md"),
    )
    .unwrap();
    commit_all(&root_b, "b rename", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::rename(
        root_a.join("notes/orig.md"),
        root_a.join("notes/renamed-a.md"),
    )
    .unwrap();
    commit_all(root_a, "a rename", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();

    // Rename detection leaves an ancestor-only conflict for `orig.md`.
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(merged.review_paths.is_empty(), "{merged:?}");

    let paths = head_tree_paths(root_a);
    assert!(
        paths.contains(&"notes/renamed-a.md".to_string()),
        "{paths:?}"
    );
    assert!(
        paths.contains(&"notes/renamed-b.md".to_string()),
        "{paths:?}"
    );
    assert!(!paths.contains(&"notes/orig.md".to_string()), "{paths:?}");
    let repo = Repository::open(root_a).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
}

#[test]
fn commit_removes_the_fsmonitor_cache_of_the_git_cli() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    commit_file(root, "notes/a.md", "# A\n", false);
    let path = root.join(".git/index");
    let mut index = fs::read(&path).unwrap();
    // An all-zero checksum is valid, as with `index.skipHash` in Git.
    index.truncate(index.len() - 20);
    index.extend(b"FSMN\0\0\0\x04data");
    index.extend([0; 20]);
    fs::write(&path, index).unwrap();

    commit_file(root, "notes/b.md", "# B\n", false);

    let index = fs::read(&path).unwrap();
    assert!(!index.windows(4).any(|bytes| bytes == b"FSMN"));
    assert_eq!(
        head_tree_paths(root),
        [".gitignore", "notes/a.md", "notes/b.md"]
    );
}

#[test]
fn fetch_from_a_remote_with_another_object_format_names_the_formats() {
    let sha1 = fixture();
    let sha256 = fixture_with(ObjectFormat::Sha256, RefFormat::Files);
    commit_file(&sha256.graph_a, "notes/a.md", "# A\n", true);
    setup(&sha1.graph_a, Some(sha256.remote_url.clone()), None).unwrap();

    let error = fetch(&sha1.graph_a, None).unwrap_err();

    assert!(matches!(error, AppError::Io { .. }), "{error:?}");
    assert!(error.message().contains("SHA-256"), "{error:?}");
}

#[test]
fn fetch_without_remote_is_a_typed_error() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("graph");
    scaffold_graph(&root);
    setup(&root, None, None).unwrap();
    let err = fetch(&root, None).unwrap_err();
    assert!(matches!(err, reflect_types::AppError::NotFound { .. }));
}

#[test]
fn adopting_an_existing_repo_appends_graph_gitignore_defaults() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("graph");
    scaffold_graph(&root);
    fs::write(root.join(".gitignore"), "node_modules/\n").unwrap();
    Repository::init(&root).unwrap();

    setup(&root, None, None).unwrap();
    let gitignore = read(&root, ".gitignore");
    assert!(gitignore.contains("node_modules/"));
    assert!(gitignore.contains("/.reflect/"));
    assert!(gitignore.contains(".DS_Store"));
    assert!(gitignore.contains("Thumbs.db"));
    assert!(gitignore.contains("*.swp"));

    // Idempotent: a second setup must not duplicate the entry.
    setup(&root, None, None).unwrap();
    let again = read(&root, ".gitignore");
    assert_eq!(again.matches(".reflect").count(), 1, "{again}");
    assert_eq!(again.matches(".DS_Store").count(), 1, "{again}");
    assert_eq!(again.matches("Thumbs.db").count(), 1, "{again}");
    assert_eq!(again.matches("*.swp").count(), 1, "{again}");
}

#[test]
fn rename_on_one_device_merges_with_edit_on_the_other() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    let base = "# Meeting Notes\n\n- agenda point one\n- agenda point two\n- agenda point three\n";
    write(root_a, "notes/01arz3ndektsv4rrffq69g5fav.md", base);
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    // Device B edits a body line of the old path.
    let root_b = second_device(&fixture);
    write(
        &root_b,
        "notes/01arz3ndektsv4rrffq69g5fav.md",
        "# Meeting Notes\n\n- agenda point one\n- agenda point two EDITED ON B\n- agenda point three\n",
    );
    commit_all(&root_b, "b edit", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    // Device A renames the file the way the rename pipeline does: the slug
    // path changes and the H1 line with it; the body is untouched.
    fs::remove_file(root_a.join("notes/01arz3ndektsv4rrffq69g5fav.md")).unwrap();
    write(
        root_a,
        "notes/meeting-notes.md",
        "# Meeting Notes\n\n- agenda point one\n- agenda point two\n- agenda point three\n",
    );
    commit_all(root_a, "rename", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();

    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(merged.review_paths.is_empty(), "{merged:?}");
    let content = read(root_a, "notes/meeting-notes.md");
    assert!(content.contains("EDITED ON B"), "{content}");
    assert!(!root_a.join("notes/01arz3ndektsv4rrffq69g5fav.md").exists());
    assert!(push(root_a, None).unwrap().pushed);
}

#[test]
fn same_title_created_on_two_devices_merges_both_notes() {
    // Two offline devices can create the same slug path.
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/seed.md", "# Seed\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(
        &root_b,
        "notes/meeting.md",
        "# Meeting\n\nnotes from device b\n",
    );
    commit_all(&root_b, "b creates", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(
        root_a,
        "notes/meeting.md",
        "# Meeting\n\nnotes from device a\n",
    );
    commit_all(root_a, "a creates", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();

    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    assert!(merged.review_paths.is_empty(), "{merged:?}");
    let content = read(root_a, "notes/meeting.md");
    assert_merged_without_markers(&content, &["# Meeting", "device a", "device b"]);
    let repo = Repository::open(root_a).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
    assert!(push(root_a, None).unwrap().pushed);
}

#[test]
fn diverging_renames_keep_both_files_and_never_wedge() {
    // Both devices retitle the same note differently while offline.
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    let base = "# Shared\n\n- line one\n- line two\n- line three\n";
    write(root_a, "notes/01arz3ndektsv4rrffq69g5fav.md", base);
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    fs::remove_file(root_b.join("notes/01arz3ndektsv4rrffq69g5fav.md")).unwrap();
    write(
        &root_b,
        "notes/title-b.md",
        "# Title B\n\n- line one\n- line two\n- line three\n",
    );
    commit_all(&root_b, "b rename", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::remove_file(root_a.join("notes/01arz3ndektsv4rrffq69g5fav.md")).unwrap();
    write(
        root_a,
        "notes/title-a.md",
        "# Title A\n\n- line one\n- line two\n- line three\n",
    );
    commit_all(root_a, "a rename", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();

    let repo = Repository::open(root_a).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean, "{merged:?}");
    assert!(root_a.join("notes/title-a.md").exists(), "{merged:?}");
    assert!(root_a.join("notes/title-b.md").exists(), "{merged:?}");
    assert!(!root_a.join("notes/01arz3ndektsv4rrffq69g5fav.md").exists());
    assert!(read(root_a, "notes/title-a.md").contains("Title A"));
    assert!(read(root_a, "notes/title-b.md").contains("Title B"));
    assert!(push(root_a, None).unwrap().pushed);
}

/// The phone pushed a new note and linked it from the daily note; the Mac
/// still has the old tree checked out and has fetched the phone's commit.
fn pulled_note_fixture() -> Fixture {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "daily/2026-10-01.md", "# 2026-10-01\n\n- morning\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/from-phone.md", PHONE_NOTE);
    write(&root_b, "daily/2026-10-01.md", PHONE_DAILY);
    commit_all(&root_b, "phone", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fetch(root_a, None).unwrap();
    fixture
}

/// Bound on every cross-thread wait so a regression hangs loudly, not forever.
const WAIT: Duration = Duration::from_secs(10);

const PHONE_NOTE: &str = "# From phone\n";
const PHONE_DAILY: &str = "# 2026-10-01\n\n- morning\n- [[From phone]]\n";

/// The next cycle after a failed pull keeps the phone's note and daily note
/// on disk, in `HEAD`, and on the remote.
fn assert_next_cycle_keeps_pulled_notes(fixture: &Fixture) {
    let root_a = &fixture.graph_a;
    commit_all(root_a, "Update notes", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    merge_remote(root_a).unwrap();
    assert!(push(root_a, None).unwrap().pushed);

    assert!(
        root_a.join("notes/from-phone.md").exists(),
        "the pulled note was deleted from the working tree ({})",
        head_message(root_a)
    );
    for (rel, expected) in [
        ("notes/from-phone.md", PHONE_NOTE),
        ("daily/2026-10-01.md", PHONE_DAILY),
    ] {
        assert_eq!(read(root_a, rel), expected, "{rel} on disk");
        assert_eq!(head_blob(root_a, rel), expected, "{rel} in HEAD");
        assert_eq!(remote_blob(fixture, rel), expected, "{rel} on the remote");
    }
}

#[test]
fn fast_forward_with_a_stale_head_lock_succeeds() {
    let fixture = pulled_note_fixture();
    fs::write(fixture.graph_a.join(".git/HEAD.lock"), b"").unwrap();
    let merged = merge_remote(&fixture.graph_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::FastForward), "{merged:?}");
    assert_eq!(read(&fixture.graph_a, "notes/from-phone.md"), PHONE_NOTE);
    assert_next_cycle_keeps_pulled_notes(&fixture);
}

#[test]
fn fast_forward_failure_before_the_ref_moves_converges_next_cycle() {
    let fixture = pulled_note_fixture();
    fault::arm(FaultPoint::BeforeFastForwardRefMove, Fault::Fail);
    assert!(merge_remote(&fixture.graph_a).is_err());
    assert_next_cycle_keeps_pulled_notes(&fixture);
}

#[test]
fn fast_forward_checkout_failure_never_reverts_pulled_notes() {
    let fixture = pulled_note_fixture();
    fault::arm(FaultPoint::BeforeFastForwardCheckout, Fault::Fail);
    assert!(merge_remote(&fixture.graph_a).is_err());
    assert_next_cycle_keeps_pulled_notes(&fixture);
}

#[test]
fn commit_during_fast_forward_never_reverts_pulled_notes() {
    // The quit-time flush commits outside the engine's queue.
    let fixture = pulled_note_fixture();
    let root_a = fixture.graph_a.clone();
    let (entered_tx, entered_rx) = mpsc::channel::<()>();
    let (resume_tx, resume_rx) = mpsc::channel::<()>();
    let pull = thread::spawn({
        let root = root_a.clone();
        move || {
            fault::arm(
                FaultPoint::BeforeFastForwardCheckout,
                Fault::hook(move || {
                    entered_tx.send(()).unwrap();
                    resume_rx.recv().unwrap();
                }),
            );
            merge_remote(&root)
        }
    });
    entered_rx.recv_timeout(WAIT).unwrap();
    let (at_boundary_tx, at_boundary_rx) = mpsc::channel::<()>();
    let (commit_done_tx, commit_done_rx) = mpsc::channel::<()>();
    let commit = thread::spawn({
        let root = root_a.clone();
        move || {
            fault::arm(
                FaultPoint::BeforeCommit,
                Fault::hook(move || at_boundary_tx.send(()).unwrap()),
            );
            let outcome = commit_all(&root, "Update notes", MAX_FILE_BYTES);
            let _ = commit_done_tx.send(());
            outcome
        }
    });
    at_boundary_rx
        .recv_timeout(WAIT)
        .expect("the competing commit never reached the repository boundary");
    // The commit blocks on the graph lock, so this bounded wait times out.
    let _ = commit_done_rx.recv_timeout(Duration::from_secs(2));
    resume_tx.send(()).unwrap();
    pull.join().unwrap().unwrap();
    commit.join().unwrap().unwrap();

    assert_next_cycle_keeps_pulled_notes(&fixture);
}

#[test]
fn merge_interrupted_before_commit_converges_next_cycle() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/a.md", "# A\n");
    commit_all(root_a, "a", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/b.md", "# B\n");
    commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, "notes/a2.md", "# A2\n");
    commit_all(root_a, "a2", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();

    // The process dies after the merge is resolved in memory.
    fault::arm(FaultPoint::BeforeMergeCommit, Fault::Panic);
    let crashed = std::panic::catch_unwind(AssertUnwindSafe(|| merge_remote(root_a)));
    assert!(crashed.is_err(), "the injected crash must unwind");

    // The next cycle needs no manual repair and loses nothing.
    commit_all(root_a, "Update notes", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    merge_remote(root_a).unwrap();
    assert!(push(root_a, None).unwrap().pushed);
    let repo = Repository::open(root_a).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
    for (rel, expected) in [
        ("notes/a.md", "# A\n"),
        ("notes/a2.md", "# A2\n"),
        ("notes/b.md", "# B\n"),
    ] {
        assert_eq!(read(root_a, rel), expected, "{rel} on disk");
        assert_eq!(head_blob(root_a, rel), expected, "{rel} in HEAD");
        assert_eq!(remote_blob(&fixture, rel), expected, "{rel} on the remote");
    }
}

/// Device A and device B each committed a different note on top of a shared
/// base, and A has fetched B's commit, so the next pull is a true merge.
fn diverged_fixture() -> Fixture {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/a.md", "# A\n");
    write(root_a, "notes/shared.md", SHARED_BASE);
    commit_all(root_a, "a", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/b.md", "# B\n");
    write(&root_b, "notes/shared.md", SHARED_FROM_B);
    commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, "notes/a2.md", "# A2\n");
    commit_all(root_a, "a2", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    fixture
}

const SHARED_BASE: &str = "# Shared\n\ntop\n\nmiddle\n\nbottom\n";
const SHARED_FROM_B: &str = "# Shared\n\ntop\n\nmiddle\n\nbottom edited on b\n";

/// Run the normal cycle and assert that every expected file is on disk, in
/// `HEAD`, and on the remote, and that the repository is not mid-operation.
fn assert_next_cycle_converges(fixture: &Fixture, expected: &[(&str, &str)]) {
    let root_a = &fixture.graph_a;
    commit_all(root_a, "Update notes", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    merge_remote(root_a).unwrap();
    assert!(push(root_a, None).unwrap().pushed);
    assert_files_agree(fixture, expected);
}

/// Every expected file is on disk, in `HEAD`, and on the remote, and the
/// repository is clean.
fn assert_files_agree(fixture: &Fixture, expected: &[(&str, &str)]) {
    let root_a = &fixture.graph_a;
    let repo = Repository::open(root_a).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
    assert!(!root_a.join(".git/MERGE_HEAD").exists());
    for (rel, expected) in expected {
        assert_eq!(read(root_a, rel), *expected, "{rel} on disk");
        assert_eq!(head_blob(root_a, rel), *expected, "{rel} in HEAD");
        assert_eq!(remote_blob(fixture, rel), *expected, "{rel} on the remote");
    }
}

fn history_len(root: &Path) -> usize {
    let repo = Repository::open(root).unwrap();
    let mut walk = repo.revwalk().unwrap();
    walk.push_head().unwrap();
    walk.count()
}

const DIVERGED_RESULT: &[(&str, &str)] = &[
    ("notes/a.md", "# A\n"),
    ("notes/a2.md", "# A2\n"),
    ("notes/b.md", "# B\n"),
    ("notes/shared.md", SHARED_FROM_B),
];

/// Like [`diverged_fixture`], but both devices also edited the same line of
/// `notes/conflict.md`, so the merge runs the ladder on it.
fn conflicting_fixture() -> Fixture {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/a.md", "# A\n");
    write(root_a, "notes/conflict.md", "# Conflict\n\noriginal line\n");
    commit_all(root_a, "a", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/b.md", "# B\n");
    write(
        &root_b,
        "notes/conflict.md",
        "# Conflict\n\nedited on bravo\n",
    );
    commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(
        root_a,
        "notes/conflict.md",
        "# Conflict\n\nedited on alpha\n",
    );
    commit_all(root_a, "a edit", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    fixture
}

fn conflicting_result(merged: &str) -> [(&str, &str); 3] {
    [
        ("notes/a.md", "# A\n"),
        ("notes/b.md", "# B\n"),
        ("notes/conflict.md", merged),
    ]
}

#[test]
fn merge_crash_before_checkout_converges_next_cycle() {
    let fixture = diverged_fixture();
    let root_a = &fixture.graph_a;
    fault::arm(FaultPoint::AfterMergeCommitBeforeCheckout, Fault::Fail);
    assert!(merge_remote(root_a).is_err());
    assert!(root_a.join("notes/a2.md").exists());
    assert!(!root_a.join("notes/b.md").exists());
    assert_eq!(read(root_a, "notes/shared.md"), SHARED_BASE);

    // The working tree still equals HEAD, so the commit has nothing to record.
    assert!(
        !commit_all(root_a, "Update notes", MAX_FILE_BYTES)
            .unwrap()
            .committed
    );
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
    let repo = Repository::open(root_a).unwrap();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(head.parent_count(), 2);
    let remote_tip = repo.refname_to_id("refs/remotes/origin/main").unwrap();
    assert_eq!(head.parent_id(1).unwrap(), remote_tip);
    assert!(push(root_a, None).unwrap().pushed);
    assert_files_agree(&fixture, DIVERGED_RESULT);

    let fixture = conflicting_fixture();
    let root_a = &fixture.graph_a;
    fault::arm(FaultPoint::AfterMergeCommitBeforeCheckout, Fault::Fail);
    assert!(merge_remote(root_a).is_err());
    assert_eq!(
        read(root_a, "notes/conflict.md"),
        "# Conflict\n\nedited on alpha\n"
    );
    assert!(
        !commit_all(root_a, "Update notes", MAX_FILE_BYTES)
            .unwrap()
            .committed
    );
    fetch(root_a, None).unwrap();
    merge_remote(root_a).unwrap();
    assert!(push(root_a, None).unwrap().pushed);
    let merged = read(root_a, "notes/conflict.md");
    assert_merged_without_markers(&merged, &["alpha", "bravo"]);
    assert_files_agree(&fixture, &conflicting_result(&merged));
}

#[test]
fn merge_crash_after_checkout_before_ref_move_converges_next_cycle() {
    // The same pull without a crash, to count the extra commit a crash costs.
    let control = diverged_fixture();
    assert_next_cycle_converges(&control, DIVERGED_RESULT);
    let control_len = history_len(&control.graph_a);

    let fixture = diverged_fixture();
    let root_a = &fixture.graph_a;
    fault::arm(FaultPoint::BeforeMergeRefMove, Fault::Fail);
    assert!(merge_remote(root_a).is_err());
    // The merged files are on disk while the branch still points at A's commit.
    assert_eq!(read(root_a, "notes/b.md"), "# B\n");
    assert!(!head_tree_paths(root_a).contains(&"notes/b.md".to_string()));
    assert!(
        commit_all(root_a, "Update notes", MAX_FILE_BYTES)
            .unwrap()
            .committed
    );
    fetch(root_a, None).unwrap();
    merge_remote(root_a).unwrap();
    assert!(push(root_a, None).unwrap().pushed);
    assert_files_agree(&fixture, DIVERGED_RESULT);
    assert_eq!(history_len(root_a), control_len + 1);

    // The ladder runs again on a note it already resolved.
    let fixture = conflicting_fixture();
    let root_a = &fixture.graph_a;
    fault::arm(FaultPoint::BeforeMergeRefMove, Fault::Fail);
    assert!(merge_remote(root_a).is_err());
    assert_merged_without_markers(&read(root_a, "notes/conflict.md"), &["alpha", "bravo"]);
    assert!(
        commit_all(root_a, "Update notes", MAX_FILE_BYTES)
            .unwrap()
            .committed
    );
    fetch(root_a, None).unwrap();
    merge_remote(root_a).unwrap();
    assert!(push(root_a, None).unwrap().pushed);
    let merged = read(root_a, "notes/conflict.md");
    assert_merged_without_markers(&merged, &["alpha", "bravo"]);
    assert_files_agree(&fixture, &conflicting_result(&merged));
}

#[test]
fn edits_after_a_merge_crash_survive_the_next_cycle() {
    let fixture = diverged_fixture();
    let root_a = &fixture.graph_a;
    fault::arm(FaultPoint::BeforeMergeRefMove, Fault::Fail);
    assert!(merge_remote(root_a).is_err());
    assert_eq!(read(root_a, "notes/shared.md"), SHARED_FROM_B);

    // The user edits the note the merge just rewrote, before the next cycle.
    let typed = "# Shared\n\ntop typed after the crash\n\nmiddle\n\nbottom edited on b\n";
    write(root_a, "notes/shared.md", typed);

    assert_next_cycle_converges(
        &fixture,
        &[
            ("notes/a.md", "# A\n"),
            ("notes/a2.md", "# A2\n"),
            ("notes/b.md", "# B\n"),
            ("notes/shared.md", typed),
        ],
    );
}

#[test]
fn edits_after_a_crash_before_checkout_keep_the_merged_changes() {
    let fixture = diverged_fixture();
    let root_a = &fixture.graph_a;
    fault::arm(FaultPoint::AfterMergeCommitBeforeCheckout, Fault::Fail);
    assert!(merge_remote(root_a).is_err());
    assert_eq!(read(root_a, "notes/shared.md"), SHARED_BASE);

    // The user edits the pre-merge version of a note the merge changed.
    write(
        root_a,
        "notes/shared.md",
        "# Shared\n\ntop typed after the crash\n\nmiddle\n\nbottom\n",
    );

    assert_next_cycle_converges(
        &fixture,
        &[
            ("notes/a.md", "# A\n"),
            ("notes/b.md", "# B\n"),
            (
                "notes/shared.md",
                "# Shared\n\ntop typed after the crash\n\nmiddle\n\nbottom edited on b\n",
            ),
        ],
    );
}

#[test]
fn a_directory_file_conflict_keeps_the_file_as_a_conflict_copy() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/seed.md", "# Seed\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/x/y.md", "# Y\n");
    commit_all(&root_b, "b dir", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, "notes/x", "file on a\n");
    commit_all(root_a, "a file", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();

    let copy = copy_in(&merged.review_paths, "notes/x (conflict ");
    assert_eq!(read(root_a, "notes/x/y.md"), "# Y\n");
    assert_eq!(read(root_a, &copy), "file on a\n");
    assert_next_cycle_converges(
        &fixture,
        &[("notes/x/y.md", "# Y\n"), (copy.as_str(), "file on a\n")],
    );
}

#[cfg(unix)]
#[test]
fn a_symlink_conflict_keeps_both_sides() {
    use std::os::unix::fs::symlink;

    let fixture = fixture();
    let root_a = &fixture.graph_a;
    symlink("base-target", root_a.join("assets/link")).unwrap();
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    fs::remove_file(root_b.join("assets/link")).unwrap();
    symlink("b-target", root_b.join("assets/link")).unwrap();
    commit_all(&root_b, "b link", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::remove_file(root_a.join("assets/link")).unwrap();
    symlink("a-target", root_a.join("assets/link")).unwrap();
    commit_all(root_a, "a link", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(!merged.review_paths.is_empty(), "{merged:?}");

    assert_eq!(
        fs::read_link(root_a.join("assets/link")).unwrap(),
        Path::new("a-target")
    );
    let copy = copy_in(&merged.review_paths, "assets/link (conflict ");
    assert_eq!(
        fs::read_link(root_a.join(&copy)).unwrap(),
        Path::new("b-target")
    );
}

#[test]
fn merge_never_leaves_merge_head() {
    for point in [
        FaultPoint::BeforeMergeCommit,
        FaultPoint::AfterMergeCommitBeforeCheckout,
        FaultPoint::BeforeMergeRefMove,
    ] {
        let fixture = diverged_fixture();
        let root_a = &fixture.graph_a;
        fault::arm(point, Fault::Fail);
        assert!(merge_remote(root_a).is_err(), "{point:?}");
        assert!(!root_a.join(".git/MERGE_HEAD").exists(), "{point:?}");
        let repo = Repository::open(root_a).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Clean, "{point:?}");
    }
}

fn age_file(path: &Path, minutes: u64) {
    let file = fs::OpenOptions::new().write(true).open(path).unwrap();
    file.set_modified(SystemTime::now() - Duration::from_secs(minutes * 60))
        .unwrap();
}

fn commit_with_lock_retry(root: &Path) -> reflect_types::AppResult<CommitOutcome> {
    super::locks::retry_after_stale_lock(root, || commit_all(root, "sync", MAX_FILE_BYTES))
}

#[test]
fn a_stale_index_lock_is_cleared_and_the_commit_retried() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "one");
    let lock = root.join(".git/index.lock");
    fs::write(&lock, "").unwrap();
    age_file(&lock, 10);

    let outcome = commit_with_lock_retry(root).unwrap();
    assert!(outcome.committed);
    assert!(!lock.exists());
}

#[test]
fn a_stale_reftable_lock_is_cleared_and_the_commit_retried() {
    let fixture = fixture_with(ObjectFormat::Sha1, RefFormat::Reftable);
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "one");
    let lock = root.join(".git/reftable/tables.list.lock");
    fs::write(&lock, "").unwrap();
    age_file(&lock, 10);

    let outcome = commit_with_lock_retry(root).unwrap();
    assert!(outcome.committed);
    assert!(!lock.exists());
}

#[test]
fn a_fresh_lock_is_left_alone_and_the_error_surfaces() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "one");
    let lock = root.join(".git/index.lock");
    fs::write(&lock, "").unwrap();

    assert!(commit_with_lock_retry(root).is_err());
    assert!(lock.exists());
}

#[cfg(unix)]
#[test]
fn a_symlinked_lock_is_never_followed() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "one");
    let outside = tempdir().unwrap();
    let target = outside.path().join("precious");
    fs::write(&target, "keep").unwrap();
    age_file(&target, 10);
    let lock = root.join(".git/index.lock");
    std::os::unix::fs::symlink(&target, &lock).unwrap();

    assert!(commit_with_lock_retry(root).is_err());
    assert!(target.exists());
    assert!(fs::symlink_metadata(&lock).is_ok());
}

#[test]
fn a_lock_path_outside_the_repository_is_never_removed() {
    let fixture = fixture();
    let outside = tempdir().unwrap();
    let stale = outside.path().join("stale.lock");
    fs::write(&stale, "").unwrap();
    age_file(&stale, 10);
    let message = format!(
        "failed to lock file '{}' for writing: the file is locked (code -14)",
        stale.display()
    );

    assert_eq!(
        super::locks::clear_stale_locks(&fixture.graph_a, &message),
        0
    );
    assert!(stale.exists());
}

// The `../` walk up to `/` only reaches the root on Unix.
#[cfg(unix)]
#[test]
fn a_relative_lock_path_in_the_message_is_ignored() {
    let fixture = fixture();
    let outside = tempdir().unwrap();
    let stale = outside.path().join("stale.lock");
    fs::write(&stale, "").unwrap();
    age_file(&stale, 10);
    let depth = std::env::current_dir().unwrap().components().count();
    let relative = format!(
        "{}{}",
        "../".repeat(depth),
        stale.strip_prefix("/").unwrap().display()
    );
    assert!(Path::new(&relative).exists());
    let message = format!("failed to lock file '{relative}' for writing");

    assert_eq!(
        super::locks::clear_stale_locks(&fixture.graph_a, &message),
        0
    );
    assert!(stale.exists());
}

#[test]
fn remote_head_reports_the_bare_repo_tip() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "first", MAX_FILE_BYTES).unwrap();
    assert!(push(root, None).unwrap().pushed);

    let other = second_device(&fixture);
    write(&other, "notes/b.md", "# B\n");
    commit_all(&other, "second", MAX_FILE_BYTES).unwrap();
    assert!(push(&other, None).unwrap().pushed);

    let tip = remote_head(root, None, None).unwrap();
    assert!(tip.remote_oid.is_some());
    assert!(tip.tracking_oid.is_some());
    assert_ne!(tip.remote_oid, tip.tracking_oid);

    fetch(root, None).unwrap();
    let tip = remote_head(root, None, None).unwrap();
    assert_eq!(tip.remote_oid, tip.tracking_oid);
}

#[test]
fn remote_head_on_an_unborn_remote_is_none() {
    let fixture = fixture();
    let tip = remote_head(&fixture.graph_a, None, None).unwrap();
    assert_eq!(tip.remote_oid, None);
    assert_eq!(tip.tracking_oid, None);
}

#[test]
fn remote_head_probes_a_url_that_is_not_origin() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "first", MAX_FILE_BYTES).unwrap();
    assert!(push(root, None).unwrap().pushed);

    // A graph with no remote at all probes the URL a connect is about to use.
    let probe = fixture._dir.path().join("probe");
    scaffold_graph(&probe);
    setup(&probe, None, None).unwrap();
    let tip = remote_head(&probe, Some(&fixture.remote_url), None).unwrap();
    assert!(tip.remote_oid.is_some());
    assert_eq!(tip.tracking_oid, None);
    assert_eq!(tip.default_branch.as_deref(), Some("main"));
    // The probe wrote nothing: `origin` is still absent.
    assert!(super::status(&probe).unwrap().remote_url.is_none());

    // An unreachable URL fails instead of being adopted.
    let missing = fixture._dir.path().join("missing.git");
    assert!(remote_head(&probe, Some(missing.to_str().unwrap()), None).is_err());
}

#[test]
fn remote_head_reports_no_default_branch_for_an_empty_remote() {
    let fixture = fixture();
    let tip = remote_head(&fixture.graph_a, Some(&fixture.remote_url), None).unwrap();
    assert_eq!(tip.default_branch, None);
}

#[test]
fn http_origin_reads_scheme_host_and_effective_port() {
    use super::remote::{HttpOrigin, http_origin};
    let origin = |scheme: &str, host: &str, port: u16| {
        Some(HttpOrigin {
            scheme: scheme.to_string(),
            host: host.to_string(),
            port,
        })
    };
    assert_eq!(
        http_origin("https://gitlab.com/a/b.git"),
        origin("https", "gitlab.com", 443)
    );
    assert_eq!(
        http_origin("https://alex:tok@GitLab.com:8443/a/b.git"),
        origin("https", "gitlab.com", 8443)
    );
    assert_eq!(
        http_origin("HTTPS://gitea.local/a/b?x#y"),
        origin("https", "gitea.local", 443)
    );
    assert_eq!(
        http_origin("http://gitea.local/a/b"),
        origin("http", "gitea.local", 80)
    );
    assert_eq!(
        http_origin("https://[2001:DB8::1]/a/b.git"),
        origin("https", "[2001:db8::1]", 443)
    );
    assert_eq!(
        http_origin("https://[::1]:8443/a/b.git"),
        origin("https", "[::1]", 8443)
    );
    assert_eq!(
        http_origin("https://[0:0:0:0:0:0:0:1]/a.git"),
        origin("https", "[::1]", 443)
    );
    assert_eq!(http_origin("https://[::1"), None);
    assert_eq!(http_origin("https://[not-an-address]/a"), None);
    assert_eq!(http_origin("https://::1:8443/a"), None);
    assert_eq!(http_origin("https://2001:db8::1/a"), None);
    assert_eq!(http_origin("https://[::1]x/a"), None);
    assert_eq!(http_origin("https://gitlab.com:/a"), None);
    assert_eq!(http_origin("https://gitlab.com:abc/a"), None);
    assert_eq!(http_origin("https:///a"), None);
    assert_eq!(http_origin("git@gitlab.com:a/b.git"), None);
    assert_eq!(http_origin("ssh://git@nas:2222/notes.git"), None);
    assert_eq!(http_origin("/Volumes/NAS/notes.git"), None);
}

#[test]
fn guard_origin_withholds_a_sign_in_from_any_other_origin() {
    use super::remote::{guard_origin, http_origin};
    let stored = http_origin("https://gitlab.com/a/b.git");
    let stored = stored.as_ref();
    assert!(guard_origin(stored, "https://GITLAB.com:443/a/b.git/info/refs").is_ok());
    // Another host, plain http on the same host, another port, and an IPv6
    // literal that is not the stored one are all refused.
    assert!(guard_origin(stored, "https://evil.example/a/b.git").is_err());
    assert!(guard_origin(stored, "http://gitlab.com/a/b.git").is_err());
    assert!(guard_origin(stored, "https://gitlab.com:8443/a/b.git").is_err());
    let v6 = http_origin("https://[2001:db8::1]/a.git");
    assert!(guard_origin(v6.as_ref(), "https://[2001:db8::2]/a.git").is_err());
    assert!(guard_origin(v6.as_ref(), "https://[2001:DB8::1]/a.git").is_ok());
    // No readable origin to compare against: withhold rather than send.
    assert!(guard_origin(None, "https://gitlab.com/a/b.git").is_err());
    assert!(guard_origin(stored, "not a url").is_err());
}

#[test]
fn a_conflict_copy_never_overwrites_an_existing_file() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    fs::write(root_a.join("assets/img.bin"), b"\x00base\x01").unwrap();
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    fs::write(root_b.join("assets/img.bin"), b"\x00from-b\x01").unwrap();
    commit_all(&root_b, "b image", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::write(root_a.join("assets/img.bin"), b"\x00from-a\x01").unwrap();
    commit_all(root_a, "a image", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    let first = merge_remote(root_a).unwrap();
    let taken = copy_in(&first.review_paths, "assets/img (conflict ");

    // Reset to the same state with an untracked file on the first name.
    let repo = Repository::open(root_a).unwrap();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    let parent = head.parent(0).unwrap();
    repo.reset(parent.as_object(), git2::ResetType::Hard, None)
        .unwrap();
    fs::write(root_a.join(&taken), b"keep me").unwrap();
    let merged = merge_remote(root_a).unwrap();
    let copy = copy_in(&merged.review_paths, "assets/img (conflict ");
    assert!(copy.ends_with(" 2).bin"), "{copy}");
    assert_eq!(fs::read(root_a.join(&taken)).unwrap(), b"keep me");
    assert_eq!(fs::read(root_a.join(&copy)).unwrap(), b"\x00from-b\x01");
}

#[test]
fn ignored_files_are_left_alone_by_the_pull() {
    let fixture = pulled_note_fixture();
    let root_a = &fixture.graph_a;
    write(root_a, ".DS_Store", "finder metadata");
    let before = fs::metadata(root_a.join(".DS_Store"))
        .unwrap()
        .modified()
        .unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::FastForward), "{merged:?}");

    assert!(
        !merged
            .changed_files
            .iter()
            .any(|change| change.path == ".DS_Store"),
        "{merged:?}"
    );
    assert_eq!(read(root_a, ".DS_Store"), "finder metadata");
    let after = fs::metadata(root_a.join(".DS_Store"))
        .unwrap()
        .modified()
        .unwrap();
    assert_eq!(before, after);
}

#[test]
fn reflect_runtime_files_never_enter_a_merge() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/a.md", "# A\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    // Another tool on the other device commits the runtime directory.
    let root_b = second_device(&fixture);
    write(&root_b, "notes/b.md", "# B\n");
    write(&root_b, ".reflect/index.sqlite", "from b");
    {
        let repo = Repository::open(&root_b).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("notes/b.md")).unwrap();
        index.add_path(Path::new(".reflect/index.sqlite")).unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let parent = repo.head().unwrap().peel_to_commit().unwrap();
        let sig = git2::Signature::now("t", "t@t").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "foreign", &tree, &[&parent])
            .unwrap();
    }
    push(&root_b, None).unwrap();

    write(root_a, ".reflect/index.sqlite", "local runtime");
    fetch(root_a, None).unwrap();
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::FastForward), "{merged:?}");

    assert_eq!(read(root_a, "notes/b.md"), "# B\n");
    assert_eq!(read(root_a, ".reflect/index.sqlite"), "local runtime");
    assert!(
        !merged
            .changed_files
            .iter()
            .any(|change| change.path.starts_with(".reflect/")),
        "{merged:?}"
    );
}

const COEXISTING_NOTE: &str = "daily/2026-10-16.md";

fn append_line(root: &Path, line: &str) {
    let mut text = read(root, COEXISTING_NOTE);
    text.push_str(line);
    text.push('\n');
    write(root, COEXISTING_NOTE, &text);
}

fn assert_clean_merge(root: &Path) {
    fetch(root, None).unwrap();
    let merged = merge_remote(root).unwrap();
    assert!(
        matches!(
            merged.kind,
            MergeKind::UpToDate | MergeKind::FastForward | MergeKind::Merged
        ),
        "{merged:?}"
    );
    assert!(merged.review_paths.is_empty(), "{merged:?}");
}

fn sync_device(root: &Path) {
    commit_all(root, "sync", MAX_FILE_BYTES).unwrap();
    assert_clean_merge(root);
    push(root, None).unwrap();
}

fn coexisting_pair() -> (Fixture, std::path::PathBuf) {
    let fixture = fixture();
    write(&fixture.graph_a, COEXISTING_NOTE, "# 2026-10-16\n\n");
    commit_all(&fixture.graph_a, "base", MAX_FILE_BYTES).unwrap();
    push(&fixture.graph_a, None).unwrap();
    let root_b = second_device(&fixture);
    (fixture, root_b)
}

fn assert_converged(fixture: &Fixture, root_b: &Path, lines: &[String]) {
    let root_a = &fixture.graph_a;
    let text = read(root_a, COEXISTING_NOTE);
    assert_eq!(read(root_b, COEXISTING_NOTE), text);
    assert_eq!(head_blob(root_a, COEXISTING_NOTE), text);
    assert_eq!(head_blob(root_b, COEXISTING_NOTE), text);
    assert_eq!(remote_blob(fixture, COEXISTING_NOTE), text);
    for marker in ["<<<<<<<", "=======", ">>>>>>>"] {
        assert!(!text.contains(marker), "{text}");
    }
    let body: Vec<&str> = text.lines().skip(2).collect();
    assert_eq!(body.len(), lines.len(), "{text}");
    for line in lines {
        assert_eq!(body.iter().filter(|got| *got == line).count(), 1, "{text}");
    }
}

#[test]
fn coexisting_devices_converge_without_text_merges() {
    let (fixture, root_b) = coexisting_pair();
    let root_a = &fixture.graph_a;
    let mut lines = Vec::new();
    for round in 0..20 {
        let line = format!("- line {round}");
        let (editor, other) = if round % 2 == 0 {
            (root_a.as_path(), root_b.as_path())
        } else {
            (root_b.as_path(), root_a.as_path())
        };
        append_line(editor, &line);
        copy_note(editor, other, COEXISTING_NOTE);
        commit_all(root_a, "a", MAX_FILE_BYTES).unwrap();
        commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
        lines.push(line);
    }

    sync_device(root_a);
    sync_device(&root_b);
    assert_clean_merge(root_a);

    assert_converged(&fixture, &root_b, &lines);
}

#[test]
fn coexisting_devices_with_a_late_icloud_copy_keep_every_line() {
    let (fixture, root_b) = coexisting_pair();
    let root_a = &fixture.graph_a;
    let mut lines = Vec::new();
    for round in 0..20 {
        if round == 10 {
            append_line(root_a, "- late a");
            append_line(&root_b, "- late b");
            commit_all(root_a, "a", MAX_FILE_BYTES).unwrap();
            push(root_a, None).unwrap();
            commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
            fetch(&root_b, None).unwrap();
            let merged = merge_remote(&root_b).unwrap();
            assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");
            assert!(merged.review_paths.is_empty(), "{merged:?}");
            push(&root_b, None).unwrap();
            copy_note(&root_b, root_a, COEXISTING_NOTE);
            commit_all(root_a, "a", MAX_FILE_BYTES).unwrap();
            lines.push("- late a".to_string());
            lines.push("- late b".to_string());
            continue;
        }
        let line = format!("- line {round}");
        let (editor, other) = if round % 2 == 0 {
            (root_a.as_path(), root_b.as_path())
        } else {
            (root_b.as_path(), root_a.as_path())
        };
        append_line(editor, &line);
        copy_note(editor, other, COEXISTING_NOTE);
        commit_all(root_a, "a", MAX_FILE_BYTES).unwrap();
        commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
        lines.push(line);
    }

    sync_device(root_a);
    sync_device(&root_b);
    assert_clean_merge(root_a);
    assert_clean_merge(&root_b);

    assert_converged(&fixture, &root_b, &lines);
}

#[test]
fn pull_all_commits_before_it_merges() {
    let fixture = pulled_note_fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/x.md", "# X\n");

    let pulled = pull_all(root_a, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(pulled.committed, "{pulled:?}");
    assert!(matches!(pulled.kind, MergeKind::Merged), "{pulled:?}");
    assert_eq!(pulled.ahead, 2, "{pulled:?}");
    assert_eq!(head_blob(root_a, "notes/x.md"), "# X\n");
    assert_eq!(read(root_a, "notes/from-phone.md"), PHONE_NOTE);
}

#[test]
fn pull_all_holds_one_lock_for_commit_and_merge() {
    let fixture = pulled_note_fixture();
    let root_a = fixture.graph_a.clone();
    write(&root_a, "notes/x.md", "# X\n");
    let (entered_tx, entered_rx) = mpsc::channel::<()>();
    let (resume_tx, resume_rx) = mpsc::channel::<()>();
    let pull = thread::spawn({
        let root = root_a.clone();
        move || {
            fault::arm(
                FaultPoint::AfterMergeCommitBeforeCheckout,
                Fault::hook(move || {
                    entered_tx.send(()).unwrap();
                    resume_rx.recv().unwrap();
                }),
            );
            pull_all(&root, "Update notes", MAX_FILE_BYTES)
        }
    });
    entered_rx.recv_timeout(WAIT).unwrap();

    // A save during the pull queues on the same graph lock.
    let (wrote_tx, wrote_rx) = mpsc::channel::<()>();
    let save = thread::spawn({
        let root = root_a.clone();
        move || {
            reflect_graph_io::with_graph_lock(&root, || {
                reflect_graph_io::write_unchecked(&root, "notes/late.md", "# Late\n")?;
                Ok(())
            })
            .unwrap();
            wrote_tx.send(()).unwrap();
        }
    });
    assert!(
        wrote_rx.recv_timeout(Duration::from_secs(1)).is_err(),
        "the save landed while the pull held the lock"
    );
    assert!(!root_a.join("notes/late.md").exists());

    resume_tx.send(()).unwrap();
    let pulled = pull.join().unwrap().unwrap();
    wrote_rx.recv_timeout(WAIT).unwrap();
    save.join().unwrap();
    assert!(pulled.committed, "{pulled:?}");
    assert_eq!(read(&root_a, "notes/late.md"), "# Late\n");
    assert!(!head_tree_paths(&root_a).contains(&"notes/late.md".to_string()));
    assert_eq!(read(&root_a, "notes/from-phone.md"), PHONE_NOTE);
}

#[test]
fn an_oversized_edit_survives_the_pull() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "assets/big.bin", "small");
    write(root_a, "notes/a.md", "# A\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/from-b.md", "# B\n");
    commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    let grown = "g".repeat(100);
    write(root_a, "assets/big.bin", &grown);
    fetch(root_a, None).unwrap();
    let pulled = pull_all(root_a, "Update notes", 64).unwrap();

    assert_eq!(read(root_a, "assets/big.bin"), grown);
    assert_eq!(head_blob(root_a, "assets/big.bin"), "small");
    assert_eq!(pulled.skipped_large_files.len(), 1, "{pulled:?}");
    assert_eq!(pulled.skipped_large_files[0].path, "assets/big.bin");
    assert_eq!(read(root_a, "notes/from-b.md"), "# B\n");
}

#[test]
fn a_leftover_cli_merge_state_is_cleared_not_refused() {
    let fixture = pulled_note_fixture();
    let root_a = &fixture.graph_a;
    {
        let repo = Repository::open(root_a).unwrap();
        let head = repo.head().unwrap().target().unwrap();
        fs::write(root_a.join(".git/MERGE_HEAD"), format!("{head}\n")).unwrap();
        fs::write(root_a.join(".git/MERGE_MSG"), "Merge branch 'x'\n").unwrap();
        assert_ne!(repo.state(), git2::RepositoryState::Clean);
    }

    let pulled = pull_all(root_a, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(matches!(pulled.kind, MergeKind::FastForward), "{pulled:?}");
    let repo = Repository::open(root_a).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
    assert_eq!(read(root_a, "notes/from-phone.md"), PHONE_NOTE);
}

#[test]
fn a_detached_head_is_reattached_to_the_backup_branch() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "base", MAX_FILE_BYTES).unwrap();
    push(root, None).unwrap();
    let oid = {
        let repo = Repository::open(root).unwrap();
        let oid = repo.head().unwrap().target().unwrap();
        repo.set_head_detached(oid).unwrap();
        oid
    };
    write(root, "notes/b.md", "# B\n");

    let pulled = pull_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(pulled.committed, "{pulled:?}");
    let repo = Repository::open(root).unwrap();
    assert!(!repo.head_detached().unwrap());
    assert_eq!(repo.head().unwrap().name().unwrap(), "refs/heads/main");
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(head.parent_id(0).unwrap(), oid);
    assert_eq!(head_blob(root, "notes/b.md"), "# B\n");
}

#[test]
fn a_write_during_the_merge_survives_the_checkout() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/ext.md", "# Ext\n\noriginal\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(&root_b, "notes/from-b.md", "# B\n");
    commit_all(&root_b, "b", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    write(root_a, "notes/local.md", "# Local\n");
    fetch(root_a, None).unwrap();
    let external = root_a.join("notes/ext.md");
    fault::arm(
        FaultPoint::AfterMergeCommitBeforeCheckout,
        Fault::hook({
            let external = external.clone();
            move || fs::write(external, "# Ext\n\nwritten by iCloud\n").unwrap()
        }),
    );
    let first = pull_all(root_a, "Update notes", MAX_FILE_BYTES);
    assert_eq!(read(root_a, "notes/ext.md"), "# Ext\n\nwritten by iCloud\n");
    drop(first);

    let next = pull_all(root_a, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(next.committed, "{next:?}");
    assert!(push(root_a, None).unwrap().pushed);
    for rel in ["notes/ext.md", "notes/from-b.md", "notes/local.md"] {
        assert_eq!(head_blob(root_a, rel), read(root_a, rel), "{rel}");
        assert_eq!(remote_blob(&fixture, rel), read(root_a, rel), "{rel}");
    }
    assert_eq!(read(root_a, "notes/ext.md"), "# Ext\n\nwritten by iCloud\n");
}

/// Commit `a.md`, then `b.md`, push, and check out the first commit the way
/// `git checkout <older>` does. Returns the older commit and the branch tip.
fn detached_behind_fixture() -> (Fixture, git2::Oid, git2::Oid) {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n");
    commit_all(root, "first", MAX_FILE_BYTES).unwrap();
    let older = Repository::open(root)
        .unwrap()
        .head()
        .unwrap()
        .target()
        .unwrap();
    write(root, "notes/b.md", "# B\n");
    commit_all(root, "second", MAX_FILE_BYTES).unwrap();
    push(root, None).unwrap();
    let repo = Repository::open(root).unwrap();
    let tip = repo.head().unwrap().target().unwrap();
    let commit = repo.find_commit(older).unwrap();
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.force();
    repo.checkout_tree(commit.as_object(), Some(&mut checkout))
        .unwrap();
    repo.set_head_detached(older).unwrap();
    assert!(!root.join("notes/b.md").exists());
    (fixture, older, tip)
}

fn assert_attached_to_main(root: &Path) -> Repository {
    let repo = Repository::open(root).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
    assert!(!repo.head_detached().unwrap());
    assert_eq!(repo.head().unwrap().name().unwrap(), "refs/heads/main");
    repo
}

#[test]
fn a_detached_head_behind_the_tip_fast_forwards_instead_of_rolling_back() {
    let (fixture, _older, tip) = detached_behind_fixture();
    let root = &fixture.graph_a;

    let pulled = pull_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(!pulled.committed, "{pulled:?}");
    assert!(matches!(pulled.kind, MergeKind::FastForward), "{pulled:?}");
    let repo = assert_attached_to_main(root);
    let head = repo.head().unwrap().target().unwrap();
    assert!(head == tip || repo.graph_descendant_of(head, tip).unwrap());
    assert_eq!(read(root, "notes/b.md"), "# B\n");
    assert_eq!(head_blob(root, "notes/b.md"), "# B\n");
}

#[test]
fn edits_made_on_a_detached_head_are_merged_into_the_branch() {
    let (fixture, older, tip) = detached_behind_fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n\nedited\n");

    let pulled = pull_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(pulled.committed, "{pulled:?}");
    assert!(matches!(pulled.kind, MergeKind::Merged), "{pulled:?}");
    let repo = assert_attached_to_main(root);
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(repo.refname_to_id("refs/heads/main").unwrap(), head.id());
    assert!(repo.graph_descendant_of(head.id(), tip).unwrap());
    assert_eq!(
        repo.find_commit(head.parent_id(0).unwrap())
            .unwrap()
            .parent_id(0)
            .unwrap(),
        older
    );
    assert_eq!(head_blob(root, "notes/a.md"), "# A\n\nedited\n");
    assert_eq!(head_blob(root, "notes/b.md"), "# B\n");
    assert_eq!(read(root, "notes/b.md"), "# B\n");
}

#[test]
fn a_detached_head_unrelated_to_the_branch_merges_without_deleting() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    write(root, "notes/a.md", "# A\n\nbranch line\n");
    write(root, "notes/b.md", "# B\n");
    commit_all(root, "branch", MAX_FILE_BYTES).unwrap();
    push(root, None).unwrap();
    let repo = Repository::open(root).unwrap();
    let tip = repo.head().unwrap().target().unwrap();
    let orphan = {
        let blob = |text: &str| repo.blob(text.as_bytes()).unwrap();
        let mut notes = repo.treebuilder(None).unwrap();
        notes
            .insert("a.md", blob("# A\n\ndetached line\n"), 0o100644)
            .unwrap();
        notes.insert("c.md", blob("# C\n"), 0o100644).unwrap();
        let notes = notes.write().unwrap();
        let mut top = repo.treebuilder(None).unwrap();
        top.insert("notes", notes, 0o040000).unwrap();
        let tree = repo.find_tree(top.write().unwrap()).unwrap();
        let sig = git2::Signature::now("t", "t@example.com").unwrap();
        repo.commit(None, &sig, &sig, "unrelated", &tree, &[])
            .unwrap()
    };
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.force().remove_untracked(true);
    repo.checkout_tree(
        repo.find_commit(orphan).unwrap().as_object(),
        Some(&mut checkout),
    )
    .unwrap();
    repo.set_head_detached(orphan).unwrap();
    assert!(repo.merge_base(orphan, tip).is_err());

    let pulled = pull_all(root, "Update notes", MAX_FILE_BYTES).unwrap();
    assert!(matches!(pulled.kind, MergeKind::Merged), "{pulled:?}");
    let repo = assert_attached_to_main(root);
    let head = repo.head().unwrap().target().unwrap();
    assert!(repo.graph_descendant_of(head, tip).unwrap());
    assert!(repo.graph_descendant_of(head, orphan).unwrap());
    assert_eq!(head_blob(root, "notes/b.md"), "# B\n");
    assert_eq!(head_blob(root, "notes/c.md"), "# C\n");
    let merged = head_blob(root, "notes/a.md");
    assert!(!merged.contains("<<<<<<<"), "{merged}");
    assert_eq!(read(root, "notes/a.md"), merged);
}

#[test]
fn an_untracked_oversized_file_does_not_delete_the_remote_file() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    write(root_a, "notes/a.md", "# A\n");
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    write(root_a, "assets/x.bin", "small");
    commit_all(root_a, "a asset", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let big = "b".repeat(100);
    write(&root_b, "assets/x.bin", &big);
    fetch(&root_b, None).unwrap();
    let pulled = pull_all(&root_b, "Update notes", 64).unwrap();
    assert_eq!(pulled.skipped_large_files.len(), 1, "{pulled:?}");
    assert_eq!(head_blob(&root_b, "assets/x.bin"), "small");

    write(&root_b, "notes/b.md", "# B\n");
    let committed = commit_all(&root_b, "Update notes", 64).unwrap();
    assert!(committed.committed, "{committed:?}");
    assert_eq!(head_blob(&root_b, "assets/x.bin"), "small");
    assert_eq!(read(&root_b, "assets/x.bin"), big);
}

#[test]
fn a_crash_before_the_ref_move_does_not_duplicate_the_copy() {
    let fixture = fixture();
    let root_a = &fixture.graph_a;
    fs::write(root_a.join("assets/img.bin"), b"\x00base\x01").unwrap();
    commit_all(root_a, "base", MAX_FILE_BYTES).unwrap();
    push(root_a, None).unwrap();

    let root_b = second_device(&fixture);
    fs::write(root_b.join("assets/img.bin"), b"\x00from-b\x01").unwrap();
    commit_all(&root_b, "b image", MAX_FILE_BYTES).unwrap();
    push(&root_b, None).unwrap();

    fs::write(root_a.join("assets/img.bin"), b"\x00from-a\x01").unwrap();
    commit_all(root_a, "a image", MAX_FILE_BYTES).unwrap();
    fetch(root_a, None).unwrap();
    fault::arm(FaultPoint::BeforeMergeRefMove, Fault::Fail);
    assert!(merge_remote(root_a).is_err());
    assert!(
        commit_all(root_a, "Update notes", MAX_FILE_BYTES)
            .unwrap()
            .committed
    );
    let merged = merge_remote(root_a).unwrap();
    assert!(matches!(merged.kind, MergeKind::Merged), "{merged:?}");

    let copy = copy_in(&merged.review_paths, "assets/img (conflict ");
    assert_eq!(merged.review_paths, vec![copy.clone()]);
    assert!(!copy.ends_with(" 2).bin"), "{copy}");
    let copies: Vec<_> = fs::read_dir(root_a.join("assets"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with("img (conflict "))
        .collect();
    assert_eq!(copies.len(), 1, "{copies:?}");
    assert_eq!(fs::read(root_a.join(&copy)).unwrap(), b"\x00from-b\x01");
}

fn object_ids(root: &Path) -> Vec<git2::Oid> {
    let repo = Repository::open(root).unwrap();
    let mut ids = Vec::new();
    repo.odb()
        .unwrap()
        .foreach(|id| {
            ids.push(*id);
            true
        })
        .unwrap();
    ids
}

fn loose_object_count(root: &Path) -> usize {
    let objects = root.join(".git/objects");
    fs::read_dir(objects)
        .unwrap()
        .flatten()
        .filter(|entry| entry.file_name().len() == 2)
        .map(|entry| fs::read_dir(entry.path()).unwrap().count())
        .sum()
}

fn pack_count(root: &Path) -> usize {
    fs::read_dir(root.join(".git/objects/pack"))
        .unwrap()
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "pack"))
        .count()
}

/// Graph A with `fetches` packs from device B (also returned), local commits,
/// an unreachable blob and a staged blob that no commit holds yet.
fn repack_fixture(fixture: Fixture, fetches: usize) -> (Fixture, PathBuf) {
    let root_a = &fixture.graph_a;
    commit_file(root_a, "notes/a.md", "# A\n", true);
    let root_b = second_device(&fixture);
    for i in 0..fetches {
        commit_file(&root_b, "notes/b.md", &format!("# B {i}\n"), true);
        fetch(root_a, None).unwrap();
        commit_file(root_a, "daily/2026-11-16.md", &format!("edit {i}\n"), false);
    }
    let repo = Repository::open(root_a).unwrap();
    repo.blob(b"unreachable").unwrap();
    write(root_a, "notes/staged.md", "staged\n");
    let mut index = repo.index().unwrap();
    index.add_path(Path::new("notes/staged.md")).unwrap();
    index.write().unwrap();
    (fixture, root_b)
}

#[test]
fn repack_keeps_every_object_in_one_pack() {
    assert_repack_keeps_every_object(fixture());
}

#[test]
fn repack_keeps_every_object_of_a_sha256_repository() {
    let fixture = fixture_with(ObjectFormat::Sha256, RefFormat::Files);
    assert_repack_keeps_every_object(fixture);
}

fn assert_repack_keeps_every_object(fixture: Fixture) {
    let (fixture, _) = repack_fixture(fixture, 3);
    let root = &fixture.graph_a;
    let before = object_ids(root);
    assert!(loose_object_count(root) > 0);
    assert!(pack_count(root) >= 3, "{}", pack_count(root));

    let outcome = repack(root, u64::MAX).unwrap();

    assert_eq!(outcome.objects, before.len());
    assert_eq!(loose_object_count(root), 0);
    assert_eq!(pack_count(root), 1);
    let repo = Repository::open(root).unwrap();
    let odb = repo.odb().unwrap();
    for id in &before {
        assert!(odb.exists(*id), "{id} is gone after the repack");
    }
    // The repository keeps working: the staged blob commits, and a pull merges.
    commit_all(root, "after repack", MAX_FILE_BYTES).unwrap();
    assert!(head_tree_paths(root).contains(&"notes/staged.md".to_string()));
    pull_all(root, "sync", MAX_FILE_BYTES).unwrap();
}

#[test]
fn repack_keeps_objects_written_while_it_packs() {
    let (fixture, _) = repack_fixture(fixture(), 1);
    let root = fixture.graph_a.clone();
    let late = Rc::new(RefCell::new(None));
    let slot = Rc::clone(&late);
    let hook_root = root.clone();
    fault::arm(
        FaultPoint::BeforeRepackRemove,
        Fault::hook(move || {
            let repo = Repository::open(&hook_root).unwrap();
            *slot.borrow_mut() = Some(repo.blob(b"written during the repack").unwrap());
        }),
    );

    repack(&root, u64::MAX).unwrap();

    let late = late.borrow().expect("the hook ran");
    let repo = Repository::open(&root).unwrap();
    assert!(repo.odb().unwrap().exists(late));
    assert_eq!(loose_object_count(&root), 1);
}

/// 80 kB that do not compress.
fn noise(seed: u32) -> Vec<u8> {
    (0..20_000u32)
        .flat_map(|i| (i ^ (seed << 16)).wrapping_mul(2_654_435_761).to_be_bytes())
        .collect()
}

#[test]
fn repack_leaves_a_big_pack_alone() {
    let (fixture, root_b) = repack_fixture(fixture(), 1);
    let root = &fixture.graph_a;
    let repo = Repository::open(root).unwrap();
    repo.blob(&noise(1)).unwrap();
    let big_pack = repack(root, u64::MAX).unwrap();
    let pack_dir = root.join(".git/objects/pack");
    let packs = || -> Vec<PathBuf> {
        fs::read_dir(&pack_dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.extension().is_some_and(|ext| ext == "pack"))
            .collect()
    };
    let big = packs().remove(0);
    for i in 0..3 {
        commit_file(&root_b, "notes/c.md", &format!("# C {i}\n"), true);
        fetch(root, None).unwrap();
    }
    commit_file(root, "notes/loose.md", "# Loose\n", false);
    let before = object_ids(root);

    let unindexed = pack_dir.join("pack-unindexed.pack");
    fs::write(&unindexed, "no index yet").unwrap();

    let outcome = repack(root, big_pack.bytes).unwrap();

    assert_eq!(outcome.removed_packs, 3);
    assert_eq!(outcome.objects, before.len() - big_pack.objects);
    assert_eq!(packs().len(), 3);
    assert!(unindexed.exists());
    assert!(big.exists());
    let repo = Repository::open(root).unwrap();
    let odb = repo.odb().unwrap();
    for id in &before {
        odb.read(*id).unwrap();
    }
}

#[test]
fn repack_removes_the_big_pack_of_an_interrupted_repack() {
    let (fixture, root_b) = repack_fixture(fixture(), 1);
    let root = &fixture.graph_a;
    let keep_pack_bytes = 120_000;
    for seed in 1..=2 {
        fs::write(root_b.join(format!("notes/{seed}.bin")), noise(seed)).unwrap();
        commit_file(&root_b, "notes/b.md", &format!("# {seed}\n"), true);
        fetch(root, None).unwrap();
    }
    fault::arm(FaultPoint::BeforeRepackRemove, Fault::Fail);
    repack(root, keep_pack_bytes).unwrap_err();
    commit_file(&root_b, "notes/b.md", "# Later\n", true);
    fetch(root, None).unwrap();
    let before = object_ids(root);

    repack(root, keep_pack_bytes).unwrap();

    assert_eq!(pack_count(root), 1);
    let repo = Repository::open(root).unwrap();
    let odb = repo.odb().unwrap();
    for id in &before {
        odb.read(*id).unwrap();
    }
}

#[test]
fn repack_accepts_a_folder_name_that_is_not_utf8() {
    let (fixture, _) = repack_fixture(fixture(), 1);
    let root = &fixture.graph_a;
    let repo = Repository::open(root).unwrap();
    let odb = repo.odb().unwrap();
    let blob = repo.blob(b"# X\n").unwrap();
    let folder = [b"100644 x.md\0", blob.as_bytes()].concat();
    let folder = odb.write(git2::ObjectType::Tree, &folder).unwrap();
    let tree = [b"40000 caf\xe9\0", folder.as_bytes()].concat();
    let tree = odb.write(git2::ObjectType::Tree, &tree).unwrap();
    let sig = git2::Signature::now("t", "t@t").unwrap();
    let tree = repo.find_tree(tree).unwrap();
    repo.commit(Some("refs/heads/old"), &sig, &sig, "old", &tree, &[])
        .unwrap();

    repack(root, u64::MAX).unwrap();

    assert_eq!(pack_count(root), 1);
    assert_eq!(loose_object_count(root), 0);
}

#[test]
fn repack_stores_versions_of_a_note_as_deltas() {
    let fixture = fixture();
    let root = &fixture.graph_a;
    let mut state = 1u32;
    let mut line = || {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        format!("{state:08x}{:08x}\n", state.rotate_left(13))
    };
    let mut notes: Vec<String> = (0..30)
        .map(|_| (0..200).map(|_| line()).collect())
        .collect();
    for (i, note) in notes.iter().enumerate() {
        write(root, &format!("notes/{i}.md"), note);
    }
    commit_all(root, "base", MAX_FILE_BYTES).unwrap();
    let base = repack(root, u64::MAX).unwrap().bytes;
    for i in 0..150 {
        let note = &mut notes[i % 30];
        note.push_str(&line());
        commit_file(root, &format!("notes/{}.md", i % 30), note, false);
    }

    let all = repack(root, u64::MAX).unwrap().bytes;

    assert!(all < base * 4, "{all} bytes after {base}");
}

#[test]
fn repack_keeps_a_pack_with_a_damaged_index() {
    let (fixture, _) = repack_fixture(fixture(), 1);
    let root = &fixture.graph_a;
    repack(root, u64::MAX).unwrap();
    let idx = fs::read_dir(root.join(".git/objects/pack"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|ext| ext == "idx"))
        .unwrap();
    let mut bytes = fs::read(&idx).unwrap();
    bytes[8..8 + 256 * 4].fill(0);
    fs::remove_file(&idx).unwrap();
    fs::write(&idx, bytes).unwrap();

    repack(root, u64::MAX).unwrap_err();

    assert!(idx.with_extension("pack").exists());
}

#[test]
fn maintain_waits_for_the_pack_limit() {
    let (fixture, root_b) = repack_fixture(fixture(), 2);
    let root = &fixture.graph_a;
    assert_eq!(maintain(root).unwrap(), None);
    assert!(loose_object_count(root) > 0);

    // One fetch per pack: past `gc.autoPackLimit` it repacks.
    while pack_count(root) <= crate::maintenance::PACK_LIMIT {
        commit_file(
            &root_b,
            "notes/b.md",
            &format!("# B {}\n", pack_count(root)),
            true,
        );
        fetch(root, None).unwrap();
    }
    let outcome = maintain(root).unwrap().expect("past the pack limit");
    assert!(outcome.removed_packs > 50, "{outcome:?}");
    assert_eq!(pack_count(root), 1);
    assert_eq!(maintain(root).unwrap(), None);
}

#[test]
fn maintain_removes_only_stale_temp_packs_below_the_thresholds() {
    let (fixture, _) = repack_fixture(fixture(), 1);
    let root = &fixture.graph_a;
    let pack_dir = root.join(".git/objects/pack");
    let stale = pack_dir.join("pack_git2_stale1");
    let fresh = pack_dir.join("pack_git2_fresh1");
    fs::write(&stale, "interrupted").unwrap();
    fs::write(&fresh, "in progress").unwrap();
    let two_days_ago = SystemTime::now() - Duration::from_secs(2 * 24 * 60 * 60);
    fs::File::options()
        .write(true)
        .open(&stale)
        .unwrap()
        .set_modified(two_days_ago)
        .unwrap();

    assert_eq!(maintain(root).unwrap(), None);

    assert!(!stale.exists());
    assert!(fresh.exists());
}

#[test]
fn maintain_ignores_kept_packs() {
    let (fixture, _) = repack_fixture(fixture(), 1);
    let root = &fixture.graph_a;
    let pack_dir = root.join(".git/objects/pack");
    // `.keep` packs are never removed, so they must not trigger a repack.
    for i in 0..60 {
        fs::write(pack_dir.join(format!("pack-kept{i}.pack")), "").unwrap();
        fs::write(pack_dir.join(format!("pack-kept{i}.keep")), "").unwrap();
    }

    assert_eq!(maintain(root).unwrap(), None);
}

#[test]
fn repack_removal_waits_for_object_readers() {
    let (fixture, _) = repack_fixture(fixture(), 1);
    let root = fixture.graph_a.clone();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let reader_root = root.clone();
    let reader = thread::spawn(move || {
        with_object_read(&reader_root, || {
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
        });
    });
    entered_rx.recv().unwrap();

    let (done_tx, done_rx) = mpsc::channel();
    let repack_root = root.clone();
    let repacker = thread::spawn(move || {
        repack(&repack_root, u64::MAX).unwrap();
        done_tx.send(()).unwrap();
    });
    assert!(
        done_rx.recv_timeout(Duration::from_millis(500)).is_err(),
        "the repack removed packs during a fetch, push or status"
    );
    release_tx.send(()).unwrap();
    done_rx.recv_timeout(Duration::from_secs(30)).unwrap();
    reader.join().unwrap();
    repacker.join().unwrap();
    assert_eq!(pack_count(&root), 1);
}
