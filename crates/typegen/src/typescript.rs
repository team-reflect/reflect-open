//! Renders a schema as TypeScript types.

use crate::{Field, Schema, Shape, Type};

/// The TypeScript module that exports every item of `schema`.
pub fn typescript(schema: &Schema) -> String {
    let mut out = String::new();
    for item in &schema.items {
        let ty = match &item.shape {
            Shape::Struct(fields) => object(fields),
            Shape::Enum { tag, variants } => variants
                .iter()
                .map(|variant| {
                    let name = format!("{:?}", variant.name);
                    let ty = match tag {
                        Some(tag) => format!("{{ {tag}: {name};\n{}}}", members(&variant.fields)),
                        None => name,
                    };
                    format!("\n{}| {ty}", docs(&variant.docs))
                })
                .collect(),
        };
        out += &format!("\n{}export type {} = {ty}\n", docs(&item.docs), item.name);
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
        Type::Object(fields) => object(fields),
    }
}

fn object(fields: &[Field]) -> String {
    if fields.is_empty() {
        return "Record<string, never>".into();
    }
    format!("{{\n{}}}", members(fields))
}

fn members(fields: &[Field]) -> String {
    let member = |field: &Field| {
        // With `exactOptionalPropertyTypes`, `?` alone rejects `undefined`.
        let (mark, or) = if field.optional {
            ("?", " | undefined")
        } else {
            ("", "")
        };
        format!(
            "{}{:?}{mark}: {}{or}\n",
            docs(&field.docs),
            field.name,
            ty(&field.ty)
        )
    };
    fields.iter().map(member).collect()
}

fn docs(docs: &str) -> String {
    if docs.is_empty() {
        return String::new();
    }
    let lines = docs
        .lines()
        .map(|line| format!(" * {line}").trim_end().to_owned() + "\n");
    format!("/**\n{} */\n", lines.collect::<String>())
}
