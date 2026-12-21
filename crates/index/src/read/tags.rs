//! The tag facets.

use rusqlite::{Connection, Row};
use sea_query::{Asterisk, Expr, ExprTrait, Func, Order, Query, SelectStatement};

use reflect_types::{AppResult, TagFacet};

use crate::schema::{Notes, Tags};
use crate::sql::{self, lit};

/// `notes JOIN tags` on the note path, from `tags`.
pub(crate) fn from_tags_join_notes(query: &mut SelectStatement) {
    query.from(Tags::Table).inner_join(
        Notes::Table,
        Expr::col((Notes::Table, Notes::Path)).equals((Tags::Table, Tags::NotePath)),
    );
}

/// The display casing and the note count of each tag key: `min(tag)`,
/// `count(*)` over `tags JOIN notes`, grouped by the key.
pub(crate) fn tag_facets() -> SelectStatement {
    let mut query = Query::select();
    query
        .expr(Func::min(Expr::col((Tags::Table, Tags::Tag))))
        .expr(Func::count(Expr::col(Asterisk)));
    from_tags_join_notes(&mut query);
    query.group_by_col((Tags::Table, Tags::TagKey));
    query
}

pub(crate) fn tag_facet(row: &Row<'_>) -> rusqlite::Result<TagFacet> {
    Ok(TagFacet {
        tag: row.get(0)?,
        count: row.get(1)?,
    })
}

/// The tag facets over non-daily notes, by tag key, each with one display
/// casing.
pub(crate) fn note_tags(conn: &Connection) -> AppResult<Vec<TagFacet>> {
    sql::query(
        conn,
        tag_facets()
            .and_where(Expr::col((Notes::Table, Notes::Kind)).eq(lit("note")))
            .order_by((Tags::Table, Tags::TagKey), Order::Asc),
        tag_facet,
    )
}
