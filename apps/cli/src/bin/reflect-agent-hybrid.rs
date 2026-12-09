use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

use clap::{Parser, Subcommand};
use reflect_cli::{
    error::CliError,
    index::{IndexOpen, detect_staleness, open_read_only},
    note_file::{parse_note_meta, read_note, read_note_text, subject_display_title, walk_notes},
    search::{SearchHit, search_index},
};
use reflect_embed::{MODEL_ID, Model};
use reflect_index::text::keys::fold_key;
use reflect_index::{FileIndexConnections, IndexSession, read};
use reflect_index_schema::{PROJECTION_VERSION_KEY, register_sqlite_vec};
use reflect_types::{AppError, ChunkHit, ChunkToEmbed, EmbeddedChunk, IndexedNote};
use reflect_utils::sha256_hex;
use serde::{Deserialize, Serialize};

type AnyError = Box<dyn std::error::Error>;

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
    rows: Vec<Projected>,
}

#[derive(Deserialize)]
struct Projected {
    indexed: IndexedNote,
    chunks: Vec<ChunkToEmbed>,
}

fn project(
    root: &Path,
    node: &Path,
    projector: &Path,
) -> Result<(Projection, HashSet<String>), AnyError> {
    let mut inputs = Vec::new();
    let mut present = HashSet::new();
    for file in walk_notes(root) {
        let path = file.rel_path;
        present.insert(path.clone());
        if file.placeholder {
            continue;
        }
        let source = read_note_text(&root.join(&path))?;
        inputs.push(DiskInput {
            public_on_disk: !parse_note_meta(&path, &source).private,
            file_hash: sha256_hex(source.as_bytes()),
            source,
            path,
            mtime: file.mtime_ms,
        });
    }
    let mut child = Command::new(node)
        .arg(projector)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let wrote = child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&inputs)?);
    let result = child.wait_with_output()?;
    if !result.status.success() || wrote.is_err() {
        return Err("Reflect note projection failed".into());
    }
    let projection: Projection = serde_json::from_slice(&result.stdout)?;
    if projection.rows.len() != inputs.len() {
        return Err("Reflect note projection returned the wrong row count".into());
    }
    Ok((projection, present))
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
            let ready = model.get_or_insert_with(|| Model::load(model_path));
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

fn refresh(root: &Path, model_path: &Path, node: &Path, projector: &Path) -> Result<(), AnyError> {
    let (projection, present) = project(root, node, projector)?;
    let session = IndexSession::new();
    let generation = session
        .open(root, &FileIndexConnections)
        .map_err(index_error)?;
    let read_generation = session.read_generation().map_err(index_error)?;
    let known = session
        .read(read_generation, read::notes::stored_file_facts)
        .map_err(index_error)?;
    let notes_seen = projection.rows.len();
    let (notes, chunks): (Vec<_>, Vec<_>) = projection
        .rows
        .into_iter()
        .map(|p| (p.indexed, p.chunks))
        .unzip();
    // Reapply the inexpensive text projection as a batch; unlike a clear,
    // IndexSession::apply preserves existing vectors for subsequent diffing.
    session.apply(generation, &notes).map_err(index_error)?;
    for orphan in known.keys().filter(|path| !present.contains(*path)) {
        session.remove(generation, orphan).map_err(index_error)?;
    }
    session
        .set_meta(
            generation,
            PROJECTION_VERSION_KEY,
            &projection.version.to_string(),
        )
        .map_err(index_error)?;

    let mut model = None;
    let (mut embedded, mut reused, mut failed) = (0, 0, 0);
    for (note, chunks) in notes.into_iter().zip(chunks) {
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
                    .apply_embeddings(generation, &note.path, &rows)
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
    root: &Path,
    lexical: Vec<SearchHit>,
    semantic: Vec<ChunkHit>,
    query: &str,
    limit: u32,
) -> (bool, Vec<Hit>) {
    let lexical = lexical
        .into_iter()
        .filter(|hit| read_note(root, &hit.path).is_ok())
        .collect();
    let semantic: Vec<_> = semantic
        .into_iter()
        .filter(|hit| !hit.is_private && read_note(root, &hit.path).is_ok())
        .collect();
    let hybrid = !semantic.is_empty();
    let results = fuse(lexical, semantic, query, hybrid)
        .into_iter()
        .filter(|hit| read_note(root, &hit.path).is_ok())
        .take(limit as usize)
        .collect();
    (hybrid, results)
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
            return Err(CliError::NoIndex(
                "no search index; run reflect-notes refresh".to_owned(),
            ));
        }
        IndexOpen::Unusable(message) => return Err(CliError::NoIndex(message)),
    };
    let conn = opened.conn;
    let stale = detect_staleness(&conn, root)?.is_stale();
    if stale {
        eprintln!("reflect: the index may be stale; run reflect-notes refresh");
    }
    let candidates = limit.saturating_mul(4).max(40);
    let lexical = search_index(&conn, query, candidates as usize)?;
    let semantic = if vec_available && !stale && !query.trim().is_empty() && limit > 0 {
        Model::load(model_path)
            .and_then(|mut model| model.embed_query(query))
            .ok()
            .and_then(|vector| read::embed::semantic_chunks(&conn, &vector, candidates).ok())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let (hybrid, results) = rank_public_hits(root, lexical, semantic, query, limit);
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
            graph.path(),
            vec![
                lexical("changed.md", "Changed", "old lexical excerpt"),
                lexical("public.md", "Public", "public excerpt"),
            ],
            vec![
                ChunkHit {
                    is_private: true,
                    ..semantic("private.md")
                },
                semantic("changed.md"),
                semantic("public.md"),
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
