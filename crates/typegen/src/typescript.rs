//! TypeScript types.

use crate::{Field, Language, Variant, prefix_lines};

/// A TypeScript module that exports every type.
pub const TYPESCRIPT: Language = Language {
    docs,
    ty,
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

fn ty(name: &str, argument: &str) -> Option<String> {
    Some(match name {
        "()" => "null".into(),
        "bool" => "boolean".into(),
        "String" => "string".into(),
        // JSON.parse reads every number as a double. Integers are exact below 2^53.
        "u16" | "u32" | "u64" | "usize" | "i64" | "isize" | "f32" | "f64" => "number".into(),
        "Value" => "unknown".into(),
        "Option" => format!("{argument} | null"),
        "Vec" => format!("Array<{argument}>"),
        "Map" => format!("Record<string, {argument}>"),
        _ => return None,
    })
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
