//! Generates TypeScript and Swift types from the serde types in Rust source.
//!
//! [`Schema::add`] parses Rust source; [`typescript`] and [`swift`] render the
//! schema. A serde attribute or a type the schema cannot hold is an error that
//! names its place in the source.

mod parse;
mod swift;
mod typescript;

use std::collections::HashSet;

pub use swift::swift;
pub use typescript::typescript;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// The types of one wire format.
#[derive(Default)]
pub struct Schema {
    items: Vec<Item>,
    names: HashSet<String>,
}

/// A named type.
struct Item {
    docs: String,
    name: String,
    shape: Shape,
}

enum Shape {
    Struct(Vec<Field>),
    /// One of a set of strings, or, with a `tag`, one of a set of objects that
    /// hold the variant's name under that key.
    Enum {
        tag: Option<String>,
        variants: Vec<Variant>,
    },
}

struct Variant {
    docs: String,
    /// The Rust name.
    ident: String,
    /// The name in JSON.
    name: String,
    fields: Vec<Field>,
}

struct Field {
    docs: String,
    /// The name in JSON.
    name: String,
    ty: Type,
    /// Whether the JSON may omit the field.
    optional: bool,
}

enum Type {
    /// `null`.
    Unit,
    Bool,
    String,
    /// A number, by its Rust name.
    Number(String),
    /// Any JSON value.
    Json,
    Nullable(Box<Type>),
    List(Box<Type>),
    /// An object with string keys.
    Map(Box<Type>),
    /// An item of the schema.
    Named(String),
}

fn prefix_lines(prefix: &str, text: &str) -> String {
    text.lines()
        .map(|line| format!("{prefix}{line}").trim_end().to_owned() + "\n")
        .collect()
}
