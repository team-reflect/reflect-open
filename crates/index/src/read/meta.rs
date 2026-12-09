//! Reads of the `index_meta` table.

use rusqlite::Connection;
use sea_query::{Expr, ExprTrait, Query};

use reflect_types::AppResult;

use crate::schema::IndexMeta;
use crate::sql;

/// Read compatibility markers on the same connection as the rows they describe.
pub fn meta(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    sql::query_optional(
        conn,
        Query::select()
            .column(IndexMeta::Value)
            .from(IndexMeta::Table)
            .and_where(Expr::col(IndexMeta::Key).eq(key)),
        |row| row.get(0),
    )
}
