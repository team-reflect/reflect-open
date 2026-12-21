//! Renders a schema as TypeScript types.

use crate::{Field, Schema, Shape, Type, Variant, prefix_lines};

/// The TypeScript module that exports every item of `schema`.
pub fn typescript(schema: &Schema) -> String {
    let mut out = String::new();
    for item in &schema.items {
        let ty = match &item.shape {
            Shape::Struct(fields) => format!(" {}", object("", fields)),
            Shape::Enum { tag, variants } => {
                let variant = |variant: &Variant| {
                    let name = format!("{:?}", variant.name);
                    let ty = match tag {
                        Some(tag) => object(&format!("{tag}: {name}\n"), &variant.fields),
                        None => name,
                    };
                    format!("{}| {ty}\n", docs(&variant.docs))
                };
                let variants: String = variants.iter().map(variant).collect();
                format!("\n{}", prefix_lines("  ", &variants).trim_end())
            }
        };
        out += &format!("\n{}export type {} ={ty}\n", docs(&item.docs), item.name);
    }
    out
}

fn ty(ty: &Type) -> String {
    match ty {
        Type::Unit => "null".into(),
        Type::Bool => "boolean".into(),
        Type::String => "string".into(),
        // JSON.parse reads every number as a double. Integers are exact below 2^53.
        Type::Number(_) => "number".into(),
        Type::Json => "unknown".into(),
        Type::Nullable(inner) => format!("{} | null", self::ty(inner)),
        Type::List(inner) => format!("Array<{}>", self::ty(inner)),
        Type::Map(inner) => format!("Record<string, {}>", self::ty(inner)),
        Type::Named(name) => name.clone(),
    }
}

/// An object type with the member `first` and one member per field.
fn object(first: &str, fields: &[Field]) -> String {
    let mut members = first.to_owned();
    for field in fields {
        // With `exactOptionalPropertyTypes`, `?` alone rejects `undefined`.
        let (mark, or) = if field.optional {
            ("?", " | undefined")
        } else {
            ("", "")
        };
        let (docs, name, ty) = (docs(&field.docs), key(&field.name), ty(&field.ty));
        members += &format!("{docs}{name}{mark}: {ty}{or}\n");
    }
    format!("{{\n{}}}", prefix_lines("  ", &members))
}

fn key(name: &str) -> String {
    if name.chars().all(|c| c.is_alphanumeric() || c == '_') {
        name.into()
    } else {
        format!("{name:?}")
    }
}

fn docs(docs: &str) -> String {
    match docs.lines().count() {
        0 => String::new(),
        1 => format!("/** {docs} */\n"),
        _ => format!("/**\n{} */\n", prefix_lines(" * ", docs)),
    }
}
