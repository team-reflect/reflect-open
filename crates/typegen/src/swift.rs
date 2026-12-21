//! Renders a schema as Swift `Codable` types.

use crate::{Field, Result, Schema, Shape, Type, Variant, camel_case};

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
        let nullable = matches!(field.ty, Type::Nullable(_));
        let (ty, default) = if field.optional && !nullable {
            (format!("{ty}?"), " = nil")
        } else {
            (ty, "")
        };
        let encode = if field.optional {
            "encodeIfPresent"
        } else {
            "encode"
        };
        properties += &format!("{}public let {name}: {ty}\n", docs(&field.docs));
        parameters.push(format!("{name}: {ty}{default}"));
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
    Ok(block(
        &format!("public struct {name}: {CONFORMANCES}"),
        &body,
    ))
}

fn strings(name: &str, variants: &[Variant]) -> String {
    let case = |v: &Variant| format!("{}case {} = {:?}\n", docs(&v.docs), case_name(v), v.name);
    let body: String = variants.iter().map(case).collect();
    block(
        &format!("public enum {name}: String, {CONFORMANCES}, CaseIterable"),
        &body,
    )
}

/// An enum with one nested struct for the fields of each variant.
fn tagged(name: &str, tag: &str, variants: &[Variant]) -> Result<String> {
    let (mut cases, mut structs) = (String::new(), String::new());
    let (mut decodes, mut encodes) = (String::new(), String::new());
    for variant in variants {
        let (case, ident, name) = (case_name(variant), &variant.ident, &variant.name);
        cases += &docs(&variant.docs);
        if variant.fields.is_empty() {
            cases += &format!("case {case}\n");
            decodes += &format!("  case {name:?}: self = .{case}\n");
            encodes += &format!("  case .{case}: try container.encode({name:?}, forKey: .tag)\n");
        } else {
            cases += &format!("case {case}({ident})\n");
            decodes += &format!("  case {name:?}: self = .{case}(try {ident}(from: decoder))\n");
            encodes += &format!(
                "  case .{case}(let value):\n    try container.encode({name:?}, forKey: .tag)\n    \
                 try value.encode(to: encoder)\n"
            );
            structs += &format!("\n{}", structure(ident, &variant.fields)?);
        }
    }
    let body = format!(
        r#"{cases}{structs}
private enum CodingKeys: String, CodingKey {{ case tag = {tag:?} }}

public init(from decoder: any Decoder) throws {{
  let container = try decoder.container(keyedBy: CodingKeys.self)
  switch try container.decode(String.self, forKey: .tag) {{
{decodes}  case let tag:
    throw DecodingError.dataCorruptedError(
      forKey: .tag, in: container, debugDescription: "Unknown {name} \(tag)")
  }}
}}

public func encode(to encoder: any Encoder) throws {{
  var container = encoder.container(keyedBy: CodingKeys.self)
  switch self {{
{encodes}  }}
}}
"#
    );
    Ok(block(&format!("public enum {name}: {CONFORMANCES}"), &body))
}

fn ty(ty: &Type) -> Result<String> {
    Ok(match ty {
        Type::Bool => "Bool".into(),
        Type::String => "String".into(),
        Type::Number(name) => match name.split_at(1) {
            ("f", "32") => "Float".into(),
            ("f", _) => "Double".into(),
            ("u", bits) => format!("UInt{}", bits.trim_start_matches("size")),
            (_, bits) => format!("Int{}", bits.trim_start_matches("size")),
        },
        Type::Nullable(inner) => format!("{}?", self::ty(inner)?),
        Type::List(inner) => format!("[{}]", self::ty(inner)?),
        Type::Map(inner) => format!("[String: {}]", self::ty(inner)?),
        Type::Named(name) => name.clone(),
        Type::Unit | Type::Json | Type::Object(_) => return Err("no Swift type".into()),
    })
}

fn case_name(variant: &Variant) -> String {
    escape(&camel_case(&variant.ident))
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
    docs.lines()
        .map(|line| format!("/// {line}").trim_end().to_owned() + "\n")
        .collect()
}

/// `head { body }`, with `body` indented.
fn block(head: &str, body: &str) -> String {
    let indent = |line: &str| {
        if line.is_empty() {
            "\n".into()
        } else {
            format!("  {line}\n")
        }
    };
    format!(
        "{head} {{\n{}}}\n",
        body.lines().map(indent).collect::<String>()
    )
}
