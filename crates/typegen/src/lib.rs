//! Generates TypeScript and Swift types from the serde types in Rust source.
//!
//! [`Schema::read`] parses a directory of `.rs` files; [`typescript`] and
//! [`swift`] render the schema. A serde attribute or a type the schema cannot
//! hold is an error that names its file and line.

mod parse;
mod swift;
mod typescript;

use std::collections::{HashMap, HashSet};

pub use parse::camel_case;
pub use swift::swift;
pub use typescript::typescript;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// The types of one wire format.
#[derive(Clone, Default)]
pub struct Schema {
    pub items: Vec<Item>,
    names: HashSet<String>,
    aliases: HashMap<String, syn::Type>,
}

/// A named type.
#[derive(Clone)]
pub struct Item {
    pub docs: String,
    pub name: String,
    pub shape: Shape,
}

#[derive(Clone)]
pub enum Shape {
    Struct(Vec<Field>),
    /// One of a set of strings, or, with a `tag`, one of a set of objects that
    /// hold the variant's name under that key.
    Enum {
        tag: Option<String>,
        variants: Vec<Variant>,
    },
}

#[derive(Clone)]
pub struct Variant {
    pub docs: String,
    /// The Rust name.
    pub ident: String,
    /// The name in JSON.
    pub name: String,
    pub fields: Vec<Field>,
}

#[derive(Clone)]
pub struct Field {
    pub docs: String,
    /// The name in JSON.
    pub name: String,
    pub ty: Type,
    /// Whether the JSON may omit the field.
    pub optional: bool,
}

#[derive(Clone)]
pub enum Type {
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
    /// An object without a name.
    Object(Vec<Field>),
}

fn indent(text: &str) -> String {
    let line = |line: &str| match line {
        "" => "\n".into(),
        _ => format!("  {line}\n"),
    };
    text.lines().map(line).collect()
}

impl Item {
    pub fn new(name: &str, docs: &str, shape: Shape) -> Self {
        Self {
            docs: docs.into(),
            name: name.into(),
            shape,
        }
    }
}

impl Shape {
    /// An enum of strings, from the Rust and the JSON name of each.
    pub fn strings<'a>(names: impl IntoIterator<Item = (&'a str, &'a str)>) -> Self {
        let variants = names.into_iter().map(|(ident, name)| Variant {
            docs: String::new(),
            ident: ident.into(),
            name: name.into(),
            fields: Vec::new(),
        });
        Self::Enum {
            tag: None,
            variants: variants.collect(),
        }
    }
}

impl Field {
    pub fn new(name: impl Into<String>, ty: Type) -> Self {
        Self {
            docs: String::new(),
            name: name.into(),
            ty,
            optional: false,
        }
    }
}
