//! Candidate retrieval for unlinked mentions. The editor verifies the live Markdown.

use reflect_types::{AppResult, MentionSource, MentionTarget};
use rusqlite::Connection;
use sea_query::extension::sqlite::SqliteBinOper;
use sea_query::{Cond, Expr, ExprTrait, Func, Order, Query};
use unicode_normalization::UnicodeNormalization;

use super::{backlinks, suggest};
use crate::schema::{Aliases, Backlinks, Notes, SearchFts};
use crate::sql::{self, lit};
use crate::text::{fts::quote_fts_literal, keys::contains_unsegmented_script};

pub(crate) fn target(conn: &Connection, path: &str) -> AppResult<Option<MentionTarget>> {
    let Some(title) = sql::query_optional(
        conn,
        Query::select()
            .column(Notes::Title)
            .from(Notes::Table)
            .and_where(Expr::col(Notes::Path).eq(path))
            .and_where(Expr::col(Notes::Kind).eq(lit("note"))),
        |row| row.get(0),
    )?
    else {
        return Ok(None);
    };
    let aliases = sql::query(
        conn,
        Query::select()
            .column(Aliases::Alias)
            .from(Aliases::Table)
            .and_where(Expr::col(Aliases::NotePath).eq(path))
            .order_by(sql::ROWID, Order::Asc),
        |row| row.get(0),
    )?;
    let winners = suggest::key_winners(conn, &backlinks::target_keys(conn, path)?)?;
    Ok(Some(MentionTarget {
        title,
        aliases,
        winners,
    }))
}

// Bound live document reads even when most hits are in code or links.
const MAX_READS: u64 = 100;

pub(crate) fn sources(
    conn: &Connection,
    path: &str,
    names: &[String],
) -> AppResult<Vec<MentionSource>> {
    if names.is_empty() {
        return Ok(Vec::new());
    }
    let mut phrases = Vec::new();
    let mut substrings = Cond::any();
    for name in names {
        // unicode61 can tokenize composed and decomposed spellings differently.
        let nfc = name.nfc().collect::<String>();
        let nfd = name.nfd().collect::<String>();
        if contains_unsegmented_script(name) {
            // unicode61 indexes a continuous run as one token. Search both
            // normal forms with the same ASCII-only lowercasing as SQLite.
            let contains = |text: &str| {
                Expr::from(
                    Func::cust("instr")
                        .arg(Func::lower(Expr::col(SearchFts::Body)))
                        .arg(text.to_ascii_lowercase()),
                )
                .gt(lit(0))
            };
            substrings = substrings.add(contains(&nfc));
            if nfd != nfc {
                substrings = substrings.add(contains(&nfd));
            }
        } else {
            phrases.push(format!("body : {}", quote_fts_literal(&nfc)));
            if nfd != nfc {
                phrases.push(format!("body : {}", quote_fts_literal(&nfd)));
            }
        }
    }
    let paths = || {
        Query::select()
            .column(SearchFts::Path)
            .from(SearchFts::Table)
            .take()
    };
    let mut matches = Cond::any();
    if !phrases.is_empty() {
        matches = matches.add(
            Expr::col(Notes::Path).in_subquery(
                paths()
                    .and_where(
                        Expr::col(SearchFts::Fts)
                            .binary(SqliteBinOper::Match, phrases.join(" OR ")),
                    )
                    .take(),
            ),
        );
    }
    if !substrings.is_empty() {
        matches =
            matches.add(Expr::col(Notes::Path).in_subquery(paths().cond_where(substrings).take()));
    }
    sql::query(
        conn,
        Query::select()
            .columns([Notes::Path, Notes::Title])
            .from(Notes::Table)
            .cond_where(matches)
            .and_where(Expr::col(Notes::Path).ne(path))
            .and_where(Expr::col(Notes::Kind).ne(lit("template")))
            .and_where(
                Expr::col(Notes::Path).not_in_subquery(
                    Query::select()
                        .column(Backlinks::SourcePath)
                        .from(Backlinks::Table)
                        .and_where(Expr::col(Backlinks::TargetPath).eq(path))
                        .take(),
                ),
            )
            .order_by_expr(backlinks::recency(), Order::Desc)
            .order_by(Notes::Path, Order::Asc)
            .limit(MAX_READS),
        |row| {
            Ok(MentionSource {
                source_path: row.get(0)?,
                source_title: row.get(1)?,
            })
        },
    )
}
