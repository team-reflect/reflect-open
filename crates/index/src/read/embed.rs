//! Reads of the embedding tables.

use std::collections::BTreeMap;

use rusqlite::{Connection, Row};
use sea_query::extension::sqlite::SqliteBinOper;
use sea_query::{Expr, ExprTrait, Func, Order, Query, SelectStatement};
use serde::{Deserialize, Serialize};

use reflect_types::{AppResult, ChunkHash, ChunkHit};

use crate::embed_write::vector_json;
use crate::schema::{EmbeddingChunks, EmbeddingVectors, Notes};
use crate::sql::{self, lit};

/// The hash and model of each stored chunk of the note at `note_path`.
pub(crate) fn chunk_hashes(conn: &Connection, note_path: &str) -> AppResult<Vec<ChunkHash>> {
    sql::query(
        conn,
        Query::select()
            .columns([EmbeddingChunks::ContentHash, EmbeddingChunks::ModelId])
            .from(EmbeddingChunks::Table)
            .and_where(Expr::col(EmbeddingChunks::NotePath).eq(note_path)),
        |row| {
            Ok(ChunkHash {
                content_hash: row.get(0)?,
                model_id: row.get(1)?,
            })
        },
    )
}

fn chunk_hit(row: &Row<'_>) -> rusqlite::Result<ChunkHit> {
    Ok(ChunkHit {
        path: row.get(0)?,
        title: row.get(1)?,
        heading: row.get(2)?,
        text: row.get(3)?,
        is_private: row.get(4)?,
        distance: row.get(5)?,
    })
}

/// The `candidates` nearest chunks to the vector with the JSON text `vector`,
/// nearest first.
fn nearest_chunks(vector: String, candidates: u32) -> SelectStatement {
    Query::select()
        .column((EmbeddingChunks::Table, EmbeddingChunks::NotePath))
        .column((Notes::Table, Notes::Title))
        .columns([
            (EmbeddingChunks::Table, EmbeddingChunks::Heading),
            (EmbeddingChunks::Table, EmbeddingChunks::Text),
        ])
        .column((Notes::Table, Notes::IsPrivate))
        .column((EmbeddingVectors::Table, EmbeddingVectors::Distance))
        .from(EmbeddingVectors::Table)
        .inner_join(
            EmbeddingChunks::Table,
            Expr::col((EmbeddingChunks::Table, EmbeddingChunks::Id))
                .equals((EmbeddingVectors::Table, EmbeddingVectors::Rowid)),
        )
        .inner_join(
            Notes::Table,
            Expr::col((Notes::Table, Notes::Path))
                .equals((EmbeddingChunks::Table, EmbeddingChunks::NotePath)),
        )
        .and_where(
            Expr::col((EmbeddingVectors::Table, EmbeddingVectors::Embedding))
                .binary(SqliteBinOper::Match, vector),
        )
        .and_where(Expr::col((EmbeddingVectors::Table, EmbeddingVectors::K)).eq(candidates))
        .order_by(
            (EmbeddingVectors::Table, EmbeddingVectors::Distance),
            Order::Asc,
        )
        .take()
}

/// The non-private chunks among the `candidates` nearest chunks to each of
/// the first `seed_limit` chunks of the note at `note_path`: one list per seed
/// chunk, nearest first. The private filter runs after the nearest-neighbour
/// limit, so a list can be shorter than `candidates`. The note's own chunks
/// are in the lists.
pub(crate) fn related_chunks(
    conn: &Connection,
    note_path: &str,
    seed_limit: u32,
    candidates: u32,
) -> AppResult<Vec<Vec<ChunkHit>>> {
    let seeds: Vec<String> = sql::query(
        conn,
        Query::select()
            .expr(Func::cust("vec_to_json").arg(Expr::col((
                EmbeddingVectors::Table,
                EmbeddingVectors::Embedding,
            ))))
            .from(EmbeddingChunks::Table)
            .inner_join(
                EmbeddingVectors::Table,
                Expr::col((EmbeddingVectors::Table, EmbeddingVectors::Rowid))
                    .equals((EmbeddingChunks::Table, EmbeddingChunks::Id)),
            )
            .and_where(Expr::col((EmbeddingChunks::Table, EmbeddingChunks::NotePath)).eq(note_path))
            .order_by(
                (EmbeddingChunks::Table, EmbeddingChunks::PosFrom),
                Order::Asc,
            )
            .limit(u64::from(seed_limit)),
        |row| row.get(0),
    )?;
    seeds
        .into_iter()
        .map(|seed| {
            sql::query(
                conn,
                nearest_chunks(seed, candidates)
                    .and_where(Expr::col((Notes::Table, Notes::IsPrivate)).eq(lit(0))),
                chunk_hit,
            )
        })
        .collect()
}

/// The nearest chunks to `vector`, nearest first, at most `candidates`.
/// Private notes are included: the caller decides what leaves the device.
pub(crate) fn semantic_chunks(
    conn: &Connection,
    vector: &[f32],
    candidates: u32,
) -> AppResult<Vec<ChunkHit>> {
    sql::query(
        conn,
        &nearest_chunks(vector_json(vector), candidates),
        chunk_hit,
    )
}

/// The inputs that must still match before a headless passage can be served.
#[derive(Debug, Serialize, Deserialize)]
pub struct EmbeddingSource {
    /// Kept separate so SQL can compare it with the indexed note revision.
    pub note_hash: String,
    /// A missing sidecar is tracked too, so its appearance invalidates the revision.
    pub sidecars: BTreeMap<String, Option<String>>,
}

/// Rank the best passage per indexed public note for a read-only agent.
/// Unlike chunk KNN, a long note or private passage cannot use up the limit.
/// Each hit carries its source revision so the caller can recheck both revision
/// and privacy against the note on disk.
pub fn public_semantic_notes(
    conn: &Connection,
    vector: &[f32],
    model_id: &str,
    max_distance: f64,
    limit: u32,
) -> AppResult<Vec<(ChunkHit, EmbeddingSource)>> {
    let mut stmt = conn.prepare_cached(
        "WITH distances AS MATERIALIZED (
             SELECT c.id, c.note_path AS path,
                    vec_distance_cosine(v.embedding, ?1) AS distance
             FROM embedding_chunks c
             JOIN notes n ON n.path = c.note_path
             JOIN embedding_vectors v ON v.rowid = c.id
             WHERE n.is_private = 0 AND c.model_id = ?2
               AND CASE WHEN json_valid(c.source_hash)
                        THEN json_extract(c.source_hash, '$.note_hash') END = n.file_hash
         ), ranked AS (
             SELECT *, row_number() OVER (PARTITION BY path ORDER BY distance, id) AS rank
             FROM distances WHERE distance <= ?3
         )
         SELECT r.path, n.title, c.heading, c.text, n.is_private, r.distance, c.source_hash
         FROM ranked r
         JOIN embedding_chunks c ON c.id = r.id
         JOIN notes n ON n.path = r.path
         WHERE r.rank = 1
         ORDER BY r.distance, r.path LIMIT ?4",
    )?;
    let rows = stmt.query_map(
        rusqlite::params![vector_json(vector), model_id, max_distance, limit],
        |row| {
            let source: String = row.get(6)?;
            let source = serde_json::from_str(&source).map_err(|cause| {
                rusqlite::Error::FromSqlConversionFailure(
                    6,
                    rusqlite::types::Type::Text,
                    Box::new(cause),
                )
            })?;
            Ok((chunk_hit(row)?, source))
        },
    )?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}
