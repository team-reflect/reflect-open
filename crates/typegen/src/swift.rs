//! Renders a schema as Swift `Codable` types.

use ident_case::RenameRule;

use crate::{Field, Result, Schema, Shape, Type, Variant, prefix_lines};

const CONFORMANCES: &str = "Codable, Sendable, Equatable";

/// The reserved words that need backticks as a property or a case.
const KEYWORDS: &str = "as associatedtype break case catch class continue default defer deinit do \
    else enum extension fallthrough false fileprivate for func guard if import in init inout \
    internal is let nil operator precedencegroup private protocol public repeat rethrows return \
    self static struct subscript super switch throw throws true try typealias var where while";

/// The Swift file that declares every item of `schema`.
pub fn swift(schema: &Schema) -> Result<String> {
    let mut out = String::new();
    for item in &schema.items {
        let declaration = match &item.shape {
            Shape::Struct(fields) => structure(&item.name, fields),
            Shape::Enum {
                tag: None,
                variants,
            } => Ok(strings(&item.name, variants)),
            Shape::Enum {
                tag: Some(tag),
                variants,
            } => tagged(&item.name, tag, variants),
        };
        let declaration = declaration.map_err(|error| format!("{}: {error}", item.name))?;
        out += &format!("\n{}{declaration}", docs(&item.docs));
    }
    Ok(out)
}

fn structure(name: &str, fields: &[Field]) -> Result<String> {
    let (mut properties, mut parameters) = (String::new(), Vec::new());
    let (mut assignments, mut encodes) = (String::new(), String::new());
    for field in fields {
        let (name, ty) = (ident(&field.name)?, ty(&field.ty)?);
        let (mark, default, encode) = if field.optional {
            ("?", " = nil", "encodeIfPresent")
        } else {
            ("", "", "encode")
        };
        properties += &format!("{}public let {name}: {ty}{mark}\n", docs(&field.docs));
        parameters.push(format!("{name}: {ty}{mark}{default}"));
        assignments += &format!("  self.{name} = {name}\n");
        encodes += &format!("  try container.{encode}({name}, forKey: .{name})\n");
    }
    let mut body = format!(
        "{properties}\npublic init({}) {{\n{assignments}}}\n",
        parameters.join(", ")
    );
    // The synthesized `encode(to:)` omits every `nil`; serde writes `null`.
    if fields
        .iter()
        .any(|field| !field.optional && matches!(field.ty, Type::Nullable(_)))
    {
        body += &format!(
            "\npublic func encode(to encoder: any Encoder) throws {{\n  \
             var container = encoder.container(keyedBy: CodingKeys.self)\n{encodes}}}\n"
        );
    }
    Ok(block("struct", name, CONFORMANCES, &body))
}

fn strings(name: &str, variants: &[Variant]) -> String {
    let case = |v: &Variant| format!("{}case {} = {:?}\n", docs(&v.docs), case_name(v), v.name);
    let body: String = variants.iter().map(case).collect();
    let conformances = format!("String, {CONFORMANCES}, CaseIterable");
    block("enum", name, &conformances, &body)
}

/// An enum with one nested struct for the fields of each variant.
fn tagged(name: &str, tag: &str, variants: &[Variant]) -> Result<String> {
    let (mut cases, mut structs) = (String::new(), String::new());
    let (mut decodes, mut encodes) = (String::new(), String::new());
    for variant in variants {
        let case = case_name(variant);
        let (mut payload, mut decode, mut bind, mut encode) = Default::default();
        if !variant.fields.is_empty() {
            let name = RenameRule::PascalCase.apply_to_field(&variant.ident);
            structs += &format!("\n{}", structure(&name, &variant.fields)?);
            payload = format!("({name})");
            decode = format!("(try {name}(from: decoder))");
            bind = "(let value)";
            encode = "\n    try value.encode(to: encoder)";
        }
        cases += &format!("{}case {case}{payload}\n", docs(&variant.docs));
        decodes += &format!("  case .{case}: self = .{case}{decode}\n");
        encodes += &format!(
            "  case .{case}{bind}:\n    try container.encode(Tag.{case}, forKey: .tag){encode}\n"
        );
    }
    let tags = strings("Tag", variants);
    let body = format!(
        "{cases}{structs}
{tags}
private enum CodingKeys: String, CodingKey {{ case tag = {tag:?} }}

public init(from decoder: any Decoder) throws {{
  let container = try decoder.container(keyedBy: CodingKeys.self)
  switch try container.decode(Tag.self, forKey: .tag) {{
{decodes}  }}
}}

public func encode(to encoder: any Encoder) throws {{
  var container = encoder.container(keyedBy: CodingKeys.self)
  switch self {{
{encodes}  }}
}}
"
    );
    Ok(block("enum", name, CONFORMANCES, &body))
}

fn ty(ty: &Type) -> Result<String> {
    Ok(match ty {
        Type::Bool => "Bool".into(),
        Type::String => "String".into(),
        Type::Number(name) => match name.as_str() {
            "f32" => "Float".into(),
            "f64" => "Double".into(),
            "isize" => "Int".into(),
            "usize" => "UInt".into(),
            // `i64` is `Int64`, `u32` is `UInt32`.
            _ => name.replace('u', "UInt").replace('i', "Int"),
        },
        Type::Nullable(inner) => format!("{}?", self::ty(inner)?),
        Type::List(inner) => format!("[{}]", self::ty(inner)?),
        Type::Map(inner) => format!("[String: {}]", self::ty(inner)?),
        Type::Named(name) => name.clone(),
        Type::Unit | Type::Json => return Err("no Swift type".into()),
    })
}

fn case_name(variant: &Variant) -> String {
    escape(&RenameRule::CamelCase.apply_to_field(&variant.ident))
}

fn ident(name: &str) -> Result<String> {
    if name.chars().all(|c| c.is_alphanumeric() || c == '_') {
        Ok(escape(name))
    } else {
        Err(format!("`{name}` is not a Swift name").into())
    }
}

fn escape(name: &str) -> String {
    if KEYWORDS.split(' ').any(|keyword| keyword == name) {
        format!("`{name}`")
    } else {
        name.into()
    }
}

fn docs(docs: &str) -> String {
    prefix_lines("/// ", docs)
}

/// A declaration with `body` indented.
fn block(kind: &str, name: &str, conformances: &str, body: &str) -> String {
    let body = prefix_lines("  ", body);
    format!("public {kind} {name}: {conformances} {{\n{body}}}\n")
}
