//! Generates TypeScript and Swift types from the serde types in Rust source.
//!
//! [`generate`] writes the types in a [`Language`]. A serde attribute, or a type
//! that the language has no name for, is an error that names its place in the
//! source.

mod parse;
mod swift;
mod typescript;

pub use parse::generate;
pub use swift::SWIFT;
pub use typescript::TYPESCRIPT;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// An output language: how to write each part of a type.
pub struct Language {
    docs: fn(&str) -> String,
    /// The type for the name of a Rust type and its last argument in this
    /// language: the item of a list, the value of a map. `None` is an error.
    ty: fn(&str, &str) -> Option<String>,
    structure: fn(name: &str, &[Field]) -> String,
    /// One of a set of strings.
    strings: fn(name: &str, &[Variant]) -> String,
    /// One of a set of objects that hold the variant's name under the key `tag`.
    tagged: fn(name: &str, tag: &str, &[Variant]) -> String,
}

struct Variant {
    /// The doc comment in the output language.
    docs: String,
    /// The Rust name.
    ident: String,
    /// The name in JSON.
    name: String,
    fields: Vec<Field>,
}

struct Field {
    /// The doc comment in the output language.
    docs: String,
    /// The name in JSON.
    name: String,
    /// The type in the output language.
    ty: String,
    /// Whether the JSON may omit the field.
    optional: bool,
}

fn prefix_lines(prefix: &str, text: &str) -> String {
    text.lines()
        .map(|line| format!("{prefix}{line}").trim_end().to_owned() + "\n")
        .collect()
}
