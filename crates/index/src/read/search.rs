//! Search over the notes: a filtered recall feed without free text, a ranked
//! lexical search with it.

use std::collections::HashMap;

use rusqlite::{Connection, Row};
use sea_query::extension::sqlite::SqliteBinOper;
use sea_query::{
    BinOper, CommonTableExpression, Cond, Condition, Expr, ExprTrait, Func, Order, Query,
    SelectStatement, WithQuery,
};

use reflect_types::{
    AppResult, GroupedSearchHit, GroupedSearchRequest, SearchHitRow, SearchRequest,
};

use super::tags::from_tags_join_notes;
use crate::schema::{Backlinks, Notes, SearchFts, Tags};
use crate::sql::{self, lit};
use crate::text::fts::{
    HIGHLIGHT_END, HIGHLIGHT_START, RANK_WEIGHTS, build_fts_groups_match, build_fts_match,
    title_recall_needles,
};

/// The columns of a hit, in the order `recall_hit` reads them.
const HIT_COLUMNS: [Notes; 7] = [
    Notes::Path,
    Notes::Title,
    Notes::DailyDate,
    Notes::Preview,
    Notes::Mtime,
    Notes::IsPinned,
    Notes::IsPrivate,
];

/// The alias of `tags` in a tag filter.
const FILTER_TAGS: &str = "filter_tags";

/// The alias of the lexical hits.
const LEXICAL: &str = "lexical";
/// The alias of the filtered notes.
const FILTERED: &str = "fn";
const FTS_HIGHLIGHTED_TITLE: &str = "fts_highlighted_title";
const SNIPPET: &str = "snippet";
const RANK: &str = "rank";
const SCORE: &str = "score";

fn links_to(target: &str) -> Expr {
    Expr::exists(
        Query::select()
            .expr(lit(1))
            .from(Backlinks::Table)
            .and_where(
                Expr::col((Backlinks::Table, Backlinks::SourcePath))
                    .equals((Notes::Table, Notes::Path)),
            )
            .and_where(Expr::col((Backlinks::Table, Backlinks::TargetPath)).eq(target))
            .take(),
    )
}

/// The filter predicates on `notes`. `tag_keys` are folded keys, matched
/// against the stored `tag_key`.
fn filters(request: &SearchRequest, tag_keys: &[String]) -> Condition {
    let note_path = || Expr::col((Notes::Table, Notes::Path));
    let mut filters = Cond::all();
    for tag_key in tag_keys {
        filters = filters.add(Expr::exists(
            Query::select()
                .expr(lit(1))
                .from_as(Tags::Table, FILTER_TAGS)
                .and_where(Expr::col((FILTER_TAGS, Tags::NotePath)).eq(note_path()))
                .and_where(Expr::col((FILTER_TAGS, Tags::TagKey)).eq(tag_key.as_str()))
                .take(),
        ));
    }
    if request.daily_only {
        filters = filters.add(Expr::col((Notes::Table, Notes::DailyDate)).is_not_null());
    }
    // An explicit daily filter and the notes-only population contradict; the
    // filter wins.
    if request.notes_only && !request.daily_only {
        filters = filters.add(Expr::col((Notes::Table, Notes::Kind)).eq(lit("note")));
    }
    if request.pinned_only {
        filters = filters.add(Expr::col((Notes::Table, Notes::IsPinned)).eq(lit(1)));
    }
    if request.exclude_private {
        filters = filters.add(Expr::col((Notes::Table, Notes::IsPrivate)).eq(lit(0)));
    }
    if let Some(target) = &request.links_to_path {
        filters = filters.add(links_to(target));
    }
    if let Some(source) = &request.linked_from_path {
        filters = filters.add(Expr::exists(
            Query::select()
                .expr(lit(1))
                .from(Backlinks::Table)
                .and_where(Expr::col((Backlinks::Table, Backlinks::TargetPath)).eq(note_path()))
                .and_where(Expr::col((Backlinks::Table, Backlinks::SourcePath)).eq(source.as_str()))
                .take(),
        ));
    }
    filters
        .add_option(
            request
                .updated_after_ms
                .map(|after| Expr::col((Notes::Table, Notes::Mtime)).gte(after)),
        )
        .add_option(
            request
                .updated_before_ms
                .map(|before| Expr::col((Notes::Table, Notes::Mtime)).lt(before)),
        )
}

fn recall_hit(row: &Row<'_>) -> rusqlite::Result<SearchHitRow> {
    Ok(SearchHitRow {
        path: row.get(0)?,
        title: row.get(1)?,
        daily_date: row.get(2)?,
        preview: row.get(3)?,
        mtime: row.get(4)?,
        is_pinned: row.get(5)?,
        is_private: row.get(6)?,
        fts_highlighted_title: None,
        snippet: None,
        tags: Vec::new(),
    })
}

/// The options of the ranked search.
#[derive(Clone, Copy, Debug)]
pub struct RankedOptions {
    /// The most tokens of a body snippet.
    pub snippet_tokens: u8,
}

/// One hit of the ranked search.
#[derive(Debug)]
pub struct RankedHit {
    pub hit: SearchHitRow,
    /// The title-boosted bm25 rank; a lower value is better. It is 0 for a
    /// hit that title recall alone admits.
    pub score: f64,
}

/// The notes that match `request`. Templates never match.
///
/// Without free text the result is a recall feed: pins first when asked, then
/// newest first. With free text it is ranked, see [`search_ranked`].
pub(crate) fn search(conn: &Connection, request: &SearchRequest) -> AppResult<Vec<SearchHitRow>> {
    if build_fts_match(&request.text).is_some() {
        let options = RankedOptions { snippet_tokens: 10 };
        let ranked = search_ranked(conn, request, options)?;
        return Ok(ranked.into_iter().map(|ranked| ranked.hit).collect());
    }
    let mut hits: Vec<SearchHitRow> = sql::query(conn, &recall_query(request), recall_hit)?;
    if request.include_tags {
        attach_tags(conn, hits.iter_mut().collect())?;
    }
    Ok(hits)
}

/// Fills the `tags` of each hit, in display casing and folded-key order.
fn attach_tags(conn: &Connection, hits: Vec<&mut SearchHitRow>) -> AppResult<()> {
    if hits.is_empty() {
        return Ok(());
    }
    let paths: Vec<String> = hits.iter().map(|hit| hit.path.clone()).collect();
    let rows: Vec<(String, String)> = sql::query(
        conn,
        Query::select()
            .columns([Tags::NotePath, Tags::Tag])
            .from(Tags::Table)
            .and_where(Expr::col(Tags::NotePath).in_subquery(sql::json_values(&paths)?))
            .order_by(Tags::TagKey, Order::Asc),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let mut tags_by_path: HashMap<String, Vec<String>> = HashMap::new();
    for (path, tag) in rows {
        tags_by_path.entry(path).or_default().push(tag);
    }
    for hit in hits {
        hit.tags = tags_by_path.remove(&hit.path).unwrap_or_default();
    }
    Ok(())
}

/// The notes that match the free text and the filters of `request`, ranked:
/// exact, prefix and all-terms title matches lead, then the title-boosted
/// bm25 rank, pins, recency and the path. Text with no search term matches
/// nothing.
pub fn search_ranked(
    conn: &Connection,
    request: &SearchRequest,
    options: RankedOptions,
) -> AppResult<Vec<RankedHit>> {
    let Some(fts_match) = build_fts_match(&request.text) else {
        return Ok(Vec::new());
    };
    let query = ranked_query(request, fts_match, options);
    let mut ranked: Vec<RankedHit> = sql::query(conn, &query, |row| {
        Ok(RankedHit {
            hit: SearchHitRow {
                fts_highlighted_title: row.get(7)?,
                snippet: row.get(8)?,
                ..recall_hit(row)?
            },
            score: row.get(9)?,
        })
    })?;
    if request.include_tags {
        attach_tags(
            conn,
            ranked.iter_mut().map(|ranked| &mut ranked.hit).collect(),
        )?;
    }
    Ok(ranked)
}

fn body_snippet(snippet_tokens: u8) -> Expr {
    Func::cust("snippet")
        .arg(Expr::col(SearchFts::Fts))
        .arg(lit(2))
        .arg(String::from(HIGHLIGHT_START))
        .arg(String::from(HIGHLIGHT_END))
        .arg(lit("…"))
        .arg(lit(i32::from(snippet_tokens)))
        .into()
}

/// Public matches ordered by daily date or local edit day. None means a group
/// has no searchable words, distinct from a valid search with no matches.
pub(crate) fn grouped_search(
    conn: &Connection,
    request: &GroupedSearchRequest,
) -> AppResult<Option<Vec<GroupedSearchHit>>> {
    let Some(expression) = build_fts_groups_match(&request.groups) else {
        return Ok(None);
    };
    let note = |column| Expr::col((Notes::Table, column));
    let edit_day = Func::cust("date")
        .arg(note(Notes::Mtime).div(lit(1000)))
        .arg(lit("unixepoch"))
        .arg(lit("localtime"));
    let day = Func::coalesce([note(Notes::DailyDate), edit_day.into()]);
    let mut query = Query::select();
    query
        .columns([(Notes::Table, Notes::Path), (Notes::Table, Notes::Title)])
        // FTS5's maximum gives chat enough context around a meeting bullet.
        .expr(body_snippet(64))
        .from(SearchFts::Table)
        .inner_join(
            Notes::Table,
            note(Notes::Path).equals((SearchFts::Table, SearchFts::Path)),
        )
        .and_where(Expr::col(SearchFts::Fts).binary(SqliteBinOper::Match, expression))
        .and_where(note(Notes::IsPrivate).eq(lit(0)))
        .and_where(note(Notes::Kind).ne(lit("template")))
        .and_where_option(request.links_to_path.as_deref().map(links_to))
        .and_where_option(
            request
                .from
                .as_deref()
                .map(|from| note(Notes::DailyDate).gte(from)),
        )
        .and_where_option(
            request
                .to
                .as_deref()
                .map(|to| note(Notes::DailyDate).lte(to)),
        )
        .order_by_expr(day.into(), Order::Desc)
        .order_by((Notes::Table, Notes::Mtime), Order::Desc)
        .order_by((Notes::Table, Notes::Path), Order::Asc)
        .limit(u64::from(request.limit));
    sql::query(conn, &query, |row| {
        Ok(GroupedSearchHit {
            path: row.get(0)?,
            title: row.get(1)?,
            snippet: row.get(2)?,
        })
    })
    .map(Some)
}

/// The lexical hits of `fts_match`: the path, the marked title and snippet,
/// and the title-boosted bm25 rank.
fn lexical_hits(fts_match: String, snippet_tokens: u8) -> SelectStatement {
    let fts = || Expr::col(SearchFts::Fts);
    let start = String::from(HIGHLIGHT_START);
    let end = String::from(HIGHLIGHT_END);
    let [path_weight, title_weight, body_weight] = RANK_WEIGHTS;
    Query::select()
        .expr_as(Expr::col((SearchFts::Table, SearchFts::Path)), Notes::Path)
        .expr_as(
            Func::cust("highlight")
                .arg(fts())
                .arg(lit(1))
                .arg(start.as_str())
                .arg(end.as_str()),
            FTS_HIGHLIGHTED_TITLE,
        )
        .expr_as(body_snippet(snippet_tokens), SNIPPET)
        .expr_as(
            Func::cust("bm25")
                .arg(fts())
                .arg(lit(path_weight))
                .arg(lit(title_weight))
                .arg(lit(body_weight)),
            RANK,
        )
        .from(SearchFts::Table)
        .and_where(fts().binary(SqliteBinOper::Match, fts_match))
        .take()
}

/// The ranked search for free text that compiles to `fts_match`.
pub(crate) fn ranked_query(
    request: &SearchRequest,
    fts_match: String,
    options: RankedOptions,
) -> WithQuery {
    // SQLite rejects `MATCH ... OR ...`, and a flattened FTS subquery under a
    // notes-first join reruns MATCH for every note. The materialized CTE
    // computes the lexical hits once; the outer join admits rows that only
    // title recall finds and keeps the FTS snippets.
    let lexical = CommonTableExpression::new()
        .query(lexical_hits(fts_match, options.snippet_tokens))
        .table_name(LEXICAL)
        .materialized(true)
        .to_owned();

    let title_key = || Expr::col((FILTERED, Notes::TitleKey));
    let instr = |text: Expr, needle: &str| Expr::from(Func::cust("instr").arg(text).arg(needle));
    // Every term matches the folded title: at a word start for scripts with
    // spaces, anywhere for scripts without.
    let needles = title_recall_needles(&request.title_key);
    let contains_all_terms = || -> Expr {
        if needles.is_empty() {
            return lit(0);
        }
        let mut all = Cond::all();
        for needle in &needles {
            let spaced_title = lit(" ").binary(BinOper::Custom("||"), title_key());
            all = all.add(instr(spaced_title, needle).gt(lit(0)));
        }
        all.into()
    };

    let mut filtered = Query::select();
    filtered
        .columns(HIT_COLUMNS.map(|column| (Notes::Table, column)))
        .column((Notes::Table, Notes::TitleKey))
        .from(Notes::Table)
        .and_where(Expr::col((Notes::Table, Notes::Kind)).ne(lit("template")));
    filtered.cond_where(filters(request, &request.tag_keys));

    // A title-only hit that title recall admits keeps score 0. A title that
    // only the tokenizer matches (`cafe` finds `Café`) keeps its bm25 rank, so
    // it still leads body hits.
    let snippet_has_match = instr(
        Func::coalesce([Expr::col((LEXICAL, SNIPPET)), lit("")]).into(),
        &String::from(HIGHLIGHT_START),
    )
    .gt(lit(0));
    let score = Expr::case(
        snippet_has_match.or(contains_all_terms().not()),
        Func::coalesce([Expr::col((LEXICAL, RANK)), lit(0)]),
    )
    .finally(lit(0));
    // The title rank: exact (0), whole-query prefix (1), all terms (2).
    let title_rank = Expr::case(title_key().eq(request.title_key.as_str()), lit(0))
        .case(instr(title_key(), &request.title_key).eq(lit(1)), lit(1))
        .case(contains_all_terms(), lit(2))
        .finally(lit(3));

    let mut query = Query::select();
    query
        .columns(HIT_COLUMNS.map(|column| (FILTERED, column)))
        .columns([(LEXICAL, FTS_HIGHLIGHTED_TITLE), (LEXICAL, SNIPPET)])
        .expr_as(score, SCORE)
        .from_subquery(filtered, FILTERED)
        .left_join(
            LEXICAL,
            Expr::col((LEXICAL, Notes::Path)).equals((FILTERED, Notes::Path)),
        )
        .cond_where(
            Cond::any()
                .add(Expr::col((LEXICAL, Notes::Path)).is_not_null())
                .add(contains_all_terms()),
        )
        .order_by_expr(title_rank.into(), Order::Asc)
        .order_by(SCORE, Order::Asc)
        .order_by((FILTERED, Notes::IsPinned), Order::Desc)
        .order_by((FILTERED, Notes::Mtime), Order::Desc)
        .order_by((FILTERED, Notes::Path), Order::Asc);
    if let Some(limit) = request.limit {
        query.limit(u64::from(limit));
    }
    query.with(Query::with().cte(lexical).to_owned())
}

/// The recall-feed order: pins first (an explicit order before unordered
/// pins), then recency, with the path as the stable tiebreak.
fn order_pinned_first(query: &mut SelectStatement) {
    query
        .order_by((Notes::Table, Notes::IsPinned), Order::Desc)
        .order_by_expr(
            Expr::col((Notes::Table, Notes::PinnedOrder)).is_null(),
            Order::Asc,
        )
        .order_by((Notes::Table, Notes::PinnedOrder), Order::Asc);
    order_recent(query);
}

/// The recall-feed order without pins: recency, then the path.
fn order_recent(query: &mut SelectStatement) {
    query
        .order_by((Notes::Table, Notes::Mtime), Order::Desc)
        .order_by((Notes::Table, Notes::Path), Order::Asc);
}

/// The recall feed of a search without free text: the notes that pass the
/// filters of `request`, pins first when asked, then newest first.
pub(crate) fn recall_query(request: &SearchRequest) -> SelectStatement {
    let mut query = Query::select();
    query.columns(HIT_COLUMNS.map(|column| (Notes::Table, column)));
    let not_template = Expr::col((Notes::Table, Notes::Kind)).ne(lit("template"));
    match request.tag_keys.split_first() {
        // Start from the rows of the first tag instead of every note.
        Some((first, rest)) => {
            query.distinct();
            from_tags_join_notes(&mut query);
            query
                .and_where(Expr::col((Tags::Table, Tags::TagKey)).eq(first.as_str()))
                .and_where(not_template)
                .cond_where(filters(request, rest));
        }
        None => {
            query
                .from(Notes::Table)
                .and_where(not_template)
                .cond_where(filters(request, &[]));
        }
    }
    if request.pinned_first {
        order_pinned_first(&mut query);
    } else {
        order_recent(&mut query);
    }
    if let Some(limit) = request.limit {
        query.limit(u64::from(limit));
    }
    query
}

#[cfg(test)]
pub(crate) fn ranked_query_plan(
    conn: &Connection,
    request: &SearchRequest,
) -> AppResult<Vec<String>> {
    let fts_match = build_fts_match(&request.text).unwrap_or_default();
    let options = RankedOptions { snippet_tokens: 10 };
    let (sql, params) = sql::build(&ranked_query(request, fts_match, options));
    let plan = conn
        .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))?
        .query_map(rusqlite::params_from_iter(params), |row| row.get(3))?
        .collect::<Result<_, _>>()?;
    Ok(plan)
}
