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

/// An output language: how to write each part of a type.
pub struct Language {
    docs: fn(&str) -> String,
    /// The name of a Rust type, and its type in this language. `{}` stands for
    /// the last argument of the Rust type: the item of a list, the value of a map.
    types: &'static [(&'static str, &'static str)],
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
