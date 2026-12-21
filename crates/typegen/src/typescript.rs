//! TypeScript types.

use crate::{Field, Language, Variant, prefix_lines};

/// A TypeScript module that exports every type.
pub const TYPESCRIPT: Language = Language {
    docs,
    types: &[
        ("()", "null"),
        ("bool", "boolean"),
        ("String", "string"),
        // JSON.parse reads every number as a double. Integers are exact below 2^53.
        ("u16", "number"),
        ("u32", "number"),
        ("u64", "number"),
        ("usize", "number"),
        ("i64", "number"),
        ("isize", "number"),
        ("f32", "number"),
        ("f64", "number"),
        ("Value", "unknown"),
        ("Option", "{} | null"),
        ("Vec", "Array<{}>"),
        ("Map", "Record<string, {}>"),
    ],
    structure: |name, fields| format!("export type {name} = {}\n", object("", fields)),
    strings: |name, variants| union(name, variants, |variant| format!("{:?}", variant.name)),
    tagged: |name, tag, variants| {
        union(name, variants, |variant| {
            object(&format!("{tag}: {:?}\n", variant.name), &variant.fields)
        })
    },
};

fn docs(docs: &str) -> String {
    match docs.lines().collect::<Vec<_>>()[..] {
        [] => String::new(),
        [line] => format!("/**{line} */\n"),
        _ => format!("/**\n{} */\n", prefix_lines(" *", docs)),
    }
}

/// A union with one member per variant.
fn union(name: &str, variants: &[Variant], member: impl Fn(&Variant) -> String) -> String {
    let members = variants
        .iter()
        .map(|variant| format!("{}| {}\n", variant.docs, member(variant)));
    let members = prefix_lines("  ", &members.collect::<String>());
    format!("export type {name} =\n{members}")
}

/// An object type with the member `first` and one member per field.
fn object(first: &str, fields: &[Field]) -> String {
    let mut members = first.to_owned();
    for Field {
        docs,
        name,
        ty,
        optional,
    } in fields
    {
        // With `exactOptionalPropertyTypes`, `?` alone rejects `undefined`.
        members += &if *optional {
            format!("{docs}{name}?: {ty} | undefined\n")
        } else {
            format!("{docs}{name}: {ty}\n")
        };
    }
    format!("{{\n{}}}", prefix_lines("  ", &members))
}
