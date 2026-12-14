//! Graph-level aggregates.

use rusqlite::Connection;
use sea_query::{Asterisk, Expr, ExprTrait, Func, Order, Query};

use reflect_types::{AppResult, GraphStats, TagFacet};

use super::tags::{tag_facet, tag_facets};
use crate::schema::{Notes, Tags};
use crate::sql::{self, lit};

/// The number of non-daily notes.
pub(crate) fn note_count(conn: &Connection) -> AppResult<u32> {
    sql::query_one(
        conn,
        Query::select()
            .expr(Func::count(Expr::col(Asterisk)))
            .from(Notes::Table)
            .and_where(Expr::col(Notes::Kind).eq(lit("note"))),
        |row| row.get(0),
    )
}

/// The aggregates of the non-private notes. `tag_limit` caps the tag facets: the most-used
/// tags win.
pub(crate) fn graph_stats(conn: &Connection, tag_limit: u32) -> AppResult<GraphStats> {
    let note_count = sql::query_one(
        conn,
        Query::select()
            .expr(Func::count(Expr::col(Asterisk)))
            .from(Notes::Table)
            .and_where(Expr::col(Notes::Kind).eq(lit("note")))
            .and_where(Expr::col(Notes::IsPrivate).eq(lit(0))),
        |row| row.get(0),
    )?;
    let (daily_note_count, earliest_daily_date, latest_daily_date) = sql::query_one(
        conn,
        Query::select()
            .expr(Func::count(Expr::col(Asterisk)))
            .expr(Func::min(Expr::col(Notes::DailyDate)))
            .expr(Func::max(Expr::col(Notes::DailyDate)))
            .from(Notes::Table)
            .and_where(Expr::col(Notes::DailyDate).is_not_null())
            .and_where(Expr::col(Notes::IsPrivate).eq(lit(0))),
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    // One row past the limit shows that more tags exist.
    let mut tags: Vec<TagFacet> = sql::query(
        conn,
        tag_facets()
            .and_where(Expr::col((Notes::Table, Notes::Kind)).eq(lit("note")))
            .and_where(Expr::col((Notes::Table, Notes::IsPrivate)).eq(lit(0)))
            .order_by_expr(Func::count(Expr::col(Asterisk)).into(), Order::Desc)
            .order_by((Tags::Table, Tags::TagKey), Order::Asc)
            .limit(u64::from(tag_limit) + 1),
        tag_facet,
    )?;
    let limit = tag_limit as usize;
    let tags_truncated = tags.len() > limit;
    tags.truncate(limit);
    Ok(GraphStats {
        note_count,
        daily_note_count,
        earliest_daily_date,
        latest_daily_date,
        tags,
        tags_truncated,
    })
}
