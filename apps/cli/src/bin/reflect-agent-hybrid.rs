use std::cmp::Ordering;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

use clap::{Parser, Subcommand};
use reflect_cli::{
    error::CliError,
    index::{IndexOpen, detect_staleness_with, open_read_only},
    note_file::{parse_note_meta, subject_display_title},
    search::{SearchHit, search_index},
};
use reflect_embed::{MODEL_ID, Model};
use reflect_graph_paths::walk_catalog;
use reflect_index::read::embed::EmbeddingSource;
use reflect_index::text::keys::fold_key;
use reflect_index::{FileIndexConnections, IndexSession, read};
use reflect_index_schema::{INDEX_FILE, PROJECTION_VERSION_KEY, REFLECT_DIR, register_sqlite_vec};
use reflect_types::{AppError, ChunkHit, ChunkToEmbed, EmbeddedChunk, IndexedNote};
use reflect_utils::note_hash;
use serde::{Deserialize, Serialize};

#[path = "../agent_files.rs"]
mod agent_files;
use agent_files::{GraphFiles, LocalRead};

type AnyError = Box<dyn std::error::Error>;
const REFRESH_PENDING: &str = "agent_embedding_refresh_pending";
const PROJECT_BATCH_BYTES: usize = 1024 * 1024;
const PROJECT_BATCH_NOTES: usize = 32;
const MAX_COSINE_DISTANCE: f64 = 0.6;
const REFRESH_HELP: &str =
    "run reflect-agent-hybrid refresh with the model, Node, and projector (see docs/cli.md)";

fn projection_version() -> &'static str {
    include_str!("../../../../packages/core/src/indexing/indexed-note.ts")
        .lines()
        .find_map(|line| line.strip_prefix("export const PROJECTION_VERSION = "))
        .expect("the TypeScript projector declares its version")
}

fn load_model(path: &Path) -> Result<Model, String> {
    if reflect_embed::supported() {
        Model::load(path)
    } else {
        Err("local embedding model is unsupported".into())
    }
}

fn index_error(error: AppError) -> String {
    error.message().to_owned()
}

#[derive(Parser)]
struct Cli {
    #[arg(long)]
    graph: PathBuf,
    #[arg(long)]
    model: PathBuf,
    #[command(subcommand)]
    command: Mode,
}

#[derive(Subcommand)]
enum Mode {
    Refresh {
        #[arg(long)]
        projector: PathBuf,
        #[arg(long)]
        node: PathBuf,
    },
    Search {
        query: String,
        #[arg(long, default_value_t = 20, value_parser = clap::value_parser!(u32).range(0..=1000))]
        limit: u32,
        #[arg(long)]
        json: bool,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiskInput {
    path: String,
    source: String,
    file_hash: String,
    mtime: u64,
    public_on_disk: bool,
}

#[derive(Deserialize)]
struct Projection {
    version: u32,
    rows: Vec<Option<Projected>>,
}

#[derive(Deserialize)]
struct Projected {
    indexed: IndexedNote,
    chunks: Vec<ChunkToEmbed>,
}

struct SourcedProjection {
    row: Projected,
    source: EmbeddingSource,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ProjectorMessage {
    #[serde(rename_all = "camelCase")]
    Read {
        note_path: String,
        path: String,
    },
    Projection(Projection),
}

fn project(
    files: &GraphFiles,
    node: &Path,
    projector: &Path,
    inputs: &[DiskInput],
) -> Result<Vec<Option<SourcedProjection>>, AnyError> {
    let mut sources: HashMap<_, _> = inputs
        .iter()
        .map(|note| {
            (
                note.path.as_str(),
                EmbeddingSource {
                    note_hash: note.file_hash.clone(),
                    sidecars: Default::default(),
                },
            )
        })
        .collect();
    let mut child = Command::new(node)
        .arg(projector)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let result = (|| -> Result<Projection, AnyError> {
        let mut input = BufWriter::new(child.stdin.take().unwrap());
        let output = BufReader::new(child.stdout.take().unwrap());
        serde_json::to_writer(&mut input, inputs)?;
        writeln!(input)?;
        input.flush()?;
        for line in output.lines() {
            match serde_json::from_str(&line?)? {
                ProjectorMessage::Read { note_path, path } => {
                    if !path.ends_with(".reflect.md") {
                        return Err("Reflect note projector requested an invalid sidecar".into());
                    }
                    let source = sources
                        .get_mut(note_path.as_str())
                        .ok_or("Reflect note projector requested a sidecar for an unknown note")?;
                    let read = files.read(&path).unwrap_or(LocalRead::Unavailable);
                    match &read {
                        LocalRead::Content { content } => {
                            source.sidecars.insert(path, Some(note_hash(content)))
                        }
                        LocalRead::Missing => source.sidecars.insert(path, None),
                        LocalRead::Unavailable => None,
                    };
                    serde_json::to_writer(&mut input, &read)?;
                    writeln!(input)?;
                    input.flush()?;
                }
                ProjectorMessage::Projection(projection) => return Ok(projection),
            }
        }
        Err("Reflect note projector did not return a projection".into())
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    if !child.wait()?.success() {
        return Err("Reflect note projection failed".into());
    }
    let projection = result?;
    if projection.rows.len() != inputs.len() {
        return Err("Reflect note projection returned the wrong row count".into());
    }
    if projection.version.to_string() != projection_version() {
        return Err("Reflect note projector does not match this binary".into());
    }
    projection
        .rows
        .into_iter()
        .zip(inputs)
        .map(|(row, input)| {
            row.map(|row| {
                if row.indexed.path != input.path || row.indexed.file_hash != input.file_hash {
                    return Err("Reflect note projector returned the wrong input revision".into());
                }
                Ok(SourcedProjection {
                    row,
                    source: sources
                        .remove(input.path.as_str())
                        .expect("unique catalog path"),
                })
            })
            .transpose()
        })
        .collect()
}

fn next_embeddings(
    model: &mut Option<Result<Model, String>>,
    model_path: &Path,
    mut hashes: HashMap<String, usize>,
    chunks: Vec<ChunkToEmbed>,
) -> Result<(Vec<EmbeddedChunk>, usize), String> {
    let mut encoded = 0;
    let mut rows = Vec::with_capacity(chunks.len());
    for c in chunks {
        let count = hashes.entry(c.content_hash.clone()).or_default();
        let vector = if *count > 0 {
            *count -= 1;
            None
        } else {
            let ready = model.get_or_insert_with(|| load_model(model_path));
            let model = ready
                .as_mut()
                .map_err(|_| "local embedding model unavailable")?;
            encoded += 1;
            Some(model.embed_document(&c.text)?)
        };
        rows.push(EmbeddedChunk {
            heading: c.heading,
            pos_from: c.pos_from,
            pos_to: c.pos_to,
            text: c.text,
            content_hash: c.content_hash,
            model_id: MODEL_ID.to_owned(),
            vector,
        });
    }
    Ok((rows, encoded))
}

fn check_index_paths(root: &Path) -> std::io::Result<()> {
    let directory = root.join(REFLECT_DIR);
    match fs::symlink_metadata(&directory) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => {
            return Err(std::io::Error::other(
                "index directory must not be redirected",
            ));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    }
    for name in [
        INDEX_FILE,
        "index.sqlite-wal",
        "index.sqlite-shm",
        "index.sqlite-journal",
    ] {
        match fs::symlink_metadata(directory.join(name)) {
            Ok(meta) if meta.is_file() => {}
            Ok(_) => return Err(std::io::Error::other("index files must not be redirected")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

fn refresh(root: &Path, model_path: &Path, node: &Path, projector: &Path) -> Result<(), AnyError> {
    let root = root.canonicalize()?;
    check_index_paths(&root)?;
    let graph_files = GraphFiles::open(&root)?;
    let catalog = walk_catalog(&root);
    let session = IndexSession::new();
    let generation = session
        .open(&root, &FileIndexConnections)
        .map_err(index_error)?;
    let read_generation = session.read_generation().map_err(index_error)?;
    let mut orphaned = session
        .read(read_generation, read::notes::stored_file_facts)
        .map_err(index_error)?;
    session
        .set_meta(generation, REFRESH_PENDING, "1")
        .map_err(index_error)?;
    let mut model = None;
    let mut deferred = false;
    let (mut notes_seen, mut embedded, mut reused, mut failed) = (0, 0, 0, 0);
    let mut files = catalog.notes.into_iter().peekable();
    while files.peek().is_some() {
        let mut inputs = Vec::new();
        let mut bytes: usize = 0;
        while inputs.len() < PROJECT_BATCH_NOTES && bytes < PROJECT_BATCH_BYTES {
            let Some(file) = files.next() else { break };
            let path = file.path;
            orphaned.remove(&path);
            if file.placeholder {
                deferred = true;
                continue;
            }
            let Ok(LocalRead::Content { content: source }) = graph_files.read(&path) else {
                deferred = true;
                continue;
            };
            bytes = bytes.saturating_add(source.len());
            inputs.push(DiskInput {
                public_on_disk: !parse_note_meta(&path, &source).private,
                file_hash: note_hash(&source),
                source,
                path,
                mtime: file.modified_ms,
            });
        }
        if inputs.is_empty() {
            continue;
        }
        let projection = project(&graph_files, node, projector, &inputs)?;
        deferred |= projection.iter().any(Option::is_none);
        let (notes, chunks): (Vec<_>, Vec<_>) = projection
            .into_iter()
            .flatten()
            .map(|SourcedProjection { row, source }| (row.indexed, (row.chunks, source)))
            .unzip();
        notes_seen += notes.len();
        session.apply(generation, &notes).map_err(index_error)?;
        for (note, (chunks, source)) in notes.into_iter().zip(chunks) {
            let hashes = session
                .embedding_chunk_hashes(read_generation, &note.path)
                .map_err(index_error)?;
            let replace_model = hashes.iter().any(|c| c.model_id != MODEL_ID);
            let mut by_hash = HashMap::new();
            if replace_model {
                session
                    .apply_embeddings(generation, &note.path, &[])
                    .map_err(index_error)?;
            } else {
                for chunk in hashes {
                    *by_hash.entry(chunk.content_hash).or_default() += 1;
                }
            }
            match next_embeddings(&mut model, model_path, by_hash, chunks) {
                Ok((rows, encoded)) => {
                    session
                        .apply_embeddings_for_source(generation, &note.path, &source, &rows)
                        .map_err(index_error)?;
                    embedded += encoded;
                    reused += rows.len() - encoded;
                }
                Err(_) => {
                    // Text is already committed. Never present an old passage
                    // as a semantic match after the new embedding failed.
                    session
                        .apply_embeddings(generation, &note.path, &[])
                        .map_err(index_error)?;
                    failed += 1;
                }
            }
        }
    }
    if !catalog.incomplete {
        for orphan in orphaned.keys() {
            session.remove(generation, orphan).map_err(index_error)?;
        }
        if !deferred {
            session
                .set_meta(generation, PROJECTION_VERSION_KEY, projection_version())
                .map_err(index_error)?;
        }
        if failed == 0 {
            session
                .set_meta(generation, REFRESH_PENDING, "0")
                .map_err(index_error)?;
        }
    }
    eprintln!(
        "Reflect agent index: notes={notes_seen} embedded_chunks={embedded} reused_chunks={reused} notes_without_embeddings_due_to_error={failed}"
    );
    Ok(())
}

#[derive(Debug, Serialize)]
struct Hit {
    path: String,
    title: String,
    snippet: String,
    score: f64,
    lexical: bool,
    semantic: bool,
    #[serde(skip)]
    exact: bool,
}

#[derive(Serialize)]
struct SearchOutput<'a> {
    query: &'a str,
    stale: bool,
    mode: &'static str,
    results: Vec<Hit>,
}

fn fuse(lexical: Vec<SearchHit>, semantic: Vec<ChunkHit>, query: &str, hybrid: bool) -> Vec<Hit> {
    let query_key = fold_key(query);
    let mut hits: Vec<_> = lexical
        .into_iter()
        .enumerate()
        .map(|(i, hit)| Hit {
            exact: fold_key(&hit.title) == query_key,
            path: hit.path,
            title: hit.title,
            snippet: hit.snippet,
            score: if hybrid {
                1.0 / (61 + i) as f64
            } else {
                hit.score
            },
            lexical: true,
            semantic: false,
        })
        .collect();
    if !hybrid {
        return hits;
    }
    let mut positions: HashMap<_, _> = hits
        .iter()
        .enumerate()
        .map(|(i, hit)| (hit.path.clone(), i))
        .collect();
    let mut next_rank = 0;
    for hit in semantic {
        if let Some(&i) = positions.get(&hit.path)
            && hits[i].semantic
        {
            continue;
        }
        let score = 1.0 / (61 + next_rank) as f64;
        next_rank += 1;
        if let Some(&i) = positions.get(&hit.path) {
            let row = &mut hits[i];
            row.score += score;
            row.semantic = true;
            if row.snippet.is_empty() {
                row.snippet = hit.text.trim().to_owned();
            }
        } else {
            positions.insert(hit.path.clone(), hits.len());
            hits.push(Hit {
                path: hit.path,
                title: hit.title,
                snippet: hit.text.trim().to_owned(),
                score,
                lexical: false,
                semantic: true,
                exact: false,
            });
        }
    }
    // Stable RRF ties prefer the lexical arm, like the desktop insertion order.
    hits.sort_by(|a, b| {
        b.exact
            .cmp(&a.exact)
            .then_with(|| b.score.partial_cmp(&a.score).unwrap_or(Ordering::Equal))
    });
    hits
}

fn rank_public_hits(
    files: &GraphFiles,
    lexical: Vec<SearchHit>,
    semantic: Vec<(ChunkHit, EmbeddingSource)>,
    query: &str,
    limit: u32,
) -> (bool, Vec<Hit>) {
    let lexical = lexical
        .into_iter()
        .filter(|hit| public_source(files, &hit.path).is_some())
        .collect();
    let semantic: Vec<_> = semantic
        .into_iter()
        .filter_map(|(hit, revision)| {
            if hit.is_private {
                return None;
            }
            let source = public_source(files, &hit.path)?;
            (note_hash(&source) == revision.note_hash
                && revision
                    .sidecars
                    .iter()
                    .all(|(path, expected)| match files.read(path) {
                        Ok(LocalRead::Content { content }) => expected
                            .as_ref()
                            .is_some_and(|hash| *hash == note_hash(&content)),
                        Ok(LocalRead::Missing) => expected.is_none(),
                        _ => false,
                    }))
            .then_some(hit)
        })
        .collect();
    let hybrid = !semantic.is_empty();
    let results = fuse(lexical, semantic, query, hybrid)
        .into_iter()
        .filter(|hit| public_source(files, &hit.path).is_some())
        .take(limit as usize)
        .collect();
    (hybrid, results)
}

fn public_source(files: &GraphFiles, path: &str) -> Option<String> {
    if !reflect_graph_paths::is_note(path) {
        return None;
    }
    let LocalRead::Content { content } = files.read(path).ok()? else {
        return None;
    };
    (!parse_note_meta(path, &content).private).then_some(content)
}

fn index_is_stale(
    conn: &rusqlite::Connection,
    root: &Path,
    files: &GraphFiles,
) -> Result<bool, CliError> {
    let meta = |key| read::meta(conn, key).map_err(|error| CliError::runtime(error.message()));
    Ok(meta(REFRESH_PENDING)?.as_deref() == Some("1")
        || meta(PROJECTION_VERSION_KEY)?.as_deref() != Some(projection_version())
        || detect_staleness_with(conn, root, |path| match files.read(path).ok()? {
            LocalRead::Content { content } => Some(content),
            _ => None,
        })?
        .is_stale())
}

fn search(
    root: &Path,
    model_path: &Path,
    query: &str,
    limit: u32,
    json: bool,
) -> Result<(), CliError> {
    let vec_available = register_sqlite_vec().is_ok();
    let opened = match open_read_only(root) {
        IndexOpen::Opened(index) => index,
        IndexOpen::Missing => {
            return Err(CliError::NoIndex(format!(
                "no search index; {REFRESH_HELP}"
            )));
        }
        IndexOpen::Unusable(message) => return Err(CliError::NoIndex(message)),
    };
    let mut conn = opened.conn;
    let files = GraphFiles::open(root).map_err(|error| CliError::runtime(error.to_string()))?;
    let tx = conn
        .transaction()
        .map_err(|error| CliError::runtime(error.to_string()))?;
    let stale = index_is_stale(&tx, root, &files)?;
    if stale {
        eprintln!("reflect: the index may be stale; {REFRESH_HELP}");
    }
    let candidates = limit.saturating_mul(4).max(40);
    let lexical = search_index(&tx, query, candidates as usize)?;
    let semantic = if vec_available && !stale && !query.trim().is_empty() && limit > 0 {
        load_model(model_path)
            .and_then(|mut model| model.embed_query(query))
            .ok()
            .and_then(|vector| {
                read::embed::public_semantic_notes(
                    &tx,
                    &vector,
                    MODEL_ID,
                    MAX_COSINE_DISTANCE,
                    candidates,
                )
                .ok()
            })
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    drop(tx);
    let (hybrid, results) = rank_public_hits(&files, lexical, semantic, query, limit);
    let output = SearchOutput {
        query,
        stale,
        mode: if hybrid { "hybrid" } else { "keyword" },
        results,
    };
    if json {
        let result = serde_json::to_string_pretty(&output)
            .map_err(|_| CliError::runtime("could not serialize search results"))?;
        println!("{result}");
        return Ok(());
    }
    if !hybrid {
        eprintln!("reflect: semantic search unavailable; showing keyword results");
    }
    for hit in output.results {
        let arm = match (hit.lexical, hit.semantic) {
            (true, true) => "lexical+semantic",
            (true, false) => "lexical",
            _ => "semantic",
        };
        println!(
            "{}\t{}\t[{arm}]",
            hit.path,
            subject_display_title(&hit.title)
        );
        if !hit.snippet.is_empty() {
            println!("    {}", hit.snippet.replace('\n', " "));
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    #[cfg(target_os = "macos")]
    // SAFETY: no other thread runs yet. Like the desktop app, disable Metal
    // residency to avoid an exit-time abort from process-lifetime weights.
    unsafe {
        std::env::set_var("GGML_METAL_NO_RESIDENCY", "1");
    }
    let cli = Cli::parse();
    match cli.command {
        Mode::Refresh { projector, node } => {
            match refresh(&cli.graph, &cli.model, &node, &projector) {
                Ok(()) => ExitCode::SUCCESS,
                Err(_) => {
                    eprintln!("reflect: agent index refresh failed");
                    ExitCode::FAILURE
                }
            }
        }
        Mode::Search { query, limit, json } => {
            match search(&cli.graph, &cli.model, &query, limit, json) {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("reflect: {err}");
                    ExitCode::from(err.exit_code())
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn refresh_refuses_redirected_index_paths() {
        use std::os::unix::fs::symlink;

        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let directory = root.path().join(REFLECT_DIR);
        let missing = root.path().join("unused");
        symlink(outside.path(), &directory).unwrap();
        assert!(
            refresh(root.path(), &missing, &missing, &missing)
                .unwrap_err()
                .to_string()
                .contains("must not be redirected")
        );
        fs::remove_file(&directory).unwrap();
        fs::create_dir(&directory).unwrap();
        symlink(outside.path().join(INDEX_FILE), directory.join(INDEX_FILE)).unwrap();
        assert!(
            refresh(root.path(), &missing, &missing, &missing)
                .unwrap_err()
                .to_string()
                .contains("must not be redirected")
        );
        assert!(!outside.path().join(INDEX_FILE).exists());
    }

    #[test]
    fn incompatible_projection_and_interrupted_refresh_are_stale() {
        let root = tempfile::tempdir().unwrap();
        let session = IndexSession::new();
        let generation = session.open(root.path(), &FileIndexConnections).unwrap();
        let files = GraphFiles::open(root.path()).unwrap();
        let IndexOpen::Opened(index) = open_read_only(root.path()) else {
            panic!("expected an index");
        };
        assert!(index_is_stale(&index.conn, root.path(), &files).unwrap());
        session
            .set_meta(generation, PROJECTION_VERSION_KEY, projection_version())
            .unwrap();
        assert!(!index_is_stale(&index.conn, root.path(), &files).unwrap());
        session.set_meta(generation, REFRESH_PENDING, "1").unwrap();
        assert!(index_is_stale(&index.conn, root.path(), &files).unwrap());
        session.set_meta(generation, REFRESH_PENDING, "0").unwrap();
        assert!(!index_is_stale(&index.conn, root.path(), &files).unwrap());
    }

    fn lexical(path: &str, title: &str, snippet: &str) -> SearchHit {
        SearchHit {
            path: path.into(),
            title: title.into(),
            snippet: snippet.into(),
            score: -1.0,
        }
    }

    fn semantic(path: &str) -> ChunkHit {
        ChunkHit {
            path: path.into(),
            title: path.into(),
            heading: None,
            text: "a passage".into(),
            is_private: false,
            distance: 0.1,
        }
    }

    #[test]
    fn wrapper_style_arguments_parse_once() {
        let cli = Cli::try_parse_from([
            "reflect-agent-hybrid",
            "--graph",
            "/graph",
            "--model",
            "/model",
            "search",
            "--json",
            "--",
            "--not-an-option",
        ])
        .unwrap();
        assert!(
            matches!(cli.command, Mode::Search { query, json: true, .. } if query == "--not-an-option")
        );
    }

    #[test]
    fn exact_title_leads_and_semantic_votes_only_once_per_note() {
        let rows = fuse(
            vec![
                lexical("exact.md", "Exact", "exact excerpt"),
                lexical("both.md", "Both", ""),
            ],
            vec![
                semantic("both.md"),
                semantic("both.md"),
                semantic("only.md"),
            ],
            "exact",
            true,
        );
        assert_eq!(
            rows.iter().map(|r| r.path.as_str()).collect::<Vec<_>>(),
            ["exact.md", "both.md", "only.md"]
        );
        assert_eq!(rows[1].score, 1.0 / 61.0 + 1.0 / 62.0);
        assert_eq!(rows[1].snippet, "a passage");
        assert!(rows[1].lexical && rows[1].semantic);
        assert!(!rows[2].lexical && rows[2].semantic);
    }

    #[test]
    fn lexical_fallback_keeps_order_and_bm25() {
        let rows = fuse(
            vec![
                lexical("first.md", "First", "excerpt"),
                lexical("name.md", "Name", ""),
            ],
            vec![],
            "Name",
            false,
        );
        assert_eq!(rows[0].path, "first.md");
        assert_eq!(rows[0].score, -1.0);
        assert!(rows[0].lexical && !rows[0].semantic);
    }

    #[test]
    fn search_excludes_indexed_private_passages_and_rechecks_both_arms_on_disk() {
        let graph = tempfile::tempdir().unwrap();
        for (path, content) in [
            ("public.md", "# Public\nExcerpt"),
            ("private.md", "# Now Public\nExcerpt"),
            ("changed.md", "---\nprivate: true\n---\n# Changed\nExcerpt"),
        ] {
            std::fs::write(graph.path().join(path), content).unwrap();
        }
        let (hybrid, rows) = rank_public_hits(
            &GraphFiles::open(graph.path()).unwrap(),
            vec![
                lexical("changed.md", "Changed", "old lexical excerpt"),
                lexical("public.md", "Public", "public excerpt"),
            ],
            vec![
                (
                    ChunkHit {
                        is_private: true,
                        ..semantic("private.md")
                    },
                    embedding_source("# Now Public\nExcerpt"),
                ),
                (
                    semantic("changed.md"),
                    embedding_source("# Changed\nExcerpt"),
                ),
                (semantic("public.md"), embedding_source("# Public\nExcerpt")),
            ],
            "Changed",
            10,
        );
        assert!(hybrid);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].path, "public.md");
        assert!(rows[0].lexical && rows[0].semantic);
    }

    #[test]
    fn changed_file_keeps_lexical_match_without_the_old_passage() {
        let graph = tempfile::tempdir().unwrap();
        fs::write(graph.path().join("public.md"), "# Public\nNew text").unwrap();
        let (hybrid, rows) = rank_public_hits(
            &GraphFiles::open(graph.path()).unwrap(),
            vec![lexical("public.md", "Public", "New text")],
            vec![(
                semantic("public.md"),
                embedding_source("# Public\nOld text"),
            )],
            "Public",
            10,
        );
        assert!(!hybrid);
        assert_eq!(rows.len(), 1);
        assert!(rows[0].lexical && !rows[0].semantic);
        assert_eq!(rows[0].snippet, "New text");
    }

    fn embedding_source(note: &str) -> EmbeddingSource {
        EmbeddingSource {
            note_hash: note_hash(note),
            sidecars: Default::default(),
        }
    }

    #[test]
    fn caption_edits_and_deletion_invalidate_semantic_results_before_refresh() {
        let graph = tempfile::tempdir().unwrap();
        let note = "# Note\n![Diagram](diagram.png)";
        fs::write(graph.path().join("note.md"), note).unwrap();
        let path = "diagram.png.reflect.md";
        let sidecar = graph.path().join(path);
        let files = GraphFiles::open(graph.path()).unwrap();
        let eligible = |caption: Option<&str>| {
            let mut source = embedding_source(note);
            source.sidecars.insert(path.into(), caption.map(note_hash));
            let (hybrid, rows) = rank_public_hits(
                &files,
                vec![lexical("note.md", "Note", "Current note text")],
                vec![(semantic("note.md"), source)],
                "Note",
                10,
            );
            assert_eq!(rows.len(), 1);
            assert!(rows[0].lexical);
            assert_eq!(rows[0].semantic, hybrid);
            hybrid
        };
        fs::write(&sidecar, "Old caption").unwrap();
        assert!(eligible(Some("Old caption")));
        fs::write(&sidecar, "New caption").unwrap();
        assert!(!eligible(Some("Old caption")));
        assert!(!eligible(None));
        fs::remove_file(&sidecar).unwrap();
        assert!(!eligible(Some("Old caption")));
        assert!(eligible(None));
    }

    #[test]
    fn unchanged_chunks_do_not_load_the_model() {
        let mut model = None;
        let (rows, encoded) = next_embeddings(
            &mut model,
            Path::new("/no/model"),
            HashMap::from([("hash".into(), 1)]),
            vec![ChunkToEmbed {
                heading: None,
                pos_from: 0,
                pos_to: 7,
                text: "passage".into(),
                content_hash: "hash".into(),
            }],
        )
        .unwrap();
        assert_eq!(encoded, 0);
        assert!(model.is_none() && rows[0].vector.is_none());
    }
}
