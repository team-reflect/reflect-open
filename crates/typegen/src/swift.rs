//! Swift `Codable` types.

use ident_case::RenameRule;

use crate::{Field, Language, Variant, prefix_lines};

/// A Swift file that declares every type as public and `Codable`.
pub const SWIFT: Language = Language {
    docs: |docs| prefix_lines("///", docs),
    ty,
    structure,
    strings,
    tagged,
};

fn ty(name: &str, argument: &str) -> Option<String> {
    Some(match name {
        "bool" => "Bool".into(),
        "String" => "String".into(),
        "u16" => "UInt16".into(),
        "u32" => "UInt32".into(),
        "u64" | "usize" => "UInt64".into(),
        // `Int` has 64 bits on every platform of the wire format.
        "i64" | "isize" => "Int".into(),
        "f32" => "Float".into(),
        "f64" => "Double".into(),
        "Option" => format!("{argument}?"),
        "Vec" => format!("[{argument}]"),
        "Map" => format!("[String: {argument}]"),
        _ => return None,
    })
}

fn structure(name: &str, fields: &[Field]) -> String {
    let (mut properties, mut parameters) = (String::new(), Vec::new());
    let (mut assignments, mut encodes) = (String::new(), String::new());
    for Field {
        docs,
        name,
        ty,
        optional,
    } in fields
    {
        let (mark, default, encode) = if *optional {
            ("?", " = nil", "encodeIfPresent")
        } else {
            ("", "", "encode")
        };
        properties += &format!("{docs}public let `{name}`: {ty}{mark}\n");
        parameters.push(format!("`{name}`: {ty}{mark}{default}"));
        assignments += &format!("  self.`{name}` = `{name}`\n");
        encodes += &format!("  try container.{encode}(`{name}`, forKey: .`{name}`)\n");
    }
    let parameters = parameters.join(", ");
    // The synthesized `encode(to:)` omits every `nil`; serde writes `null`.
    let body = format!(
        "{properties}
public init({parameters}) {{
{assignments}}}

public func encode(to encoder: any Encoder) throws {{
  var container = encoder.container(keyedBy: CodingKeys.self)
{encodes}}}
"
    );
    block("struct", name, "", &body)
}

fn strings(name: &str, variants: &[Variant]) -> String {
    let case = |v: &Variant| format!("{}case {} = {:?}\n", v.docs, case_name(v), v.name);
    let body: String = variants.iter().map(case).collect();
    block("enum", name, "String, CaseIterable, ", &body)
}

/// An enum with one nested struct for the fields of each variant.
fn tagged(name: &str, tag: &str, variants: &[Variant]) -> String {
    let (mut cases, mut structs) = (String::new(), String::new());
    let (mut decodes, mut encodes) = (String::new(), String::new());
    for variant in variants {
        let case = case_name(variant);
        let (mut payload, mut decode, mut bind, mut encode) = Default::default();
        if !variant.fields.is_empty() {
            let name = RenameRule::PascalCase.apply_to_field(&variant.ident);
            structs += &format!("\n{}", structure(&name, &variant.fields));
            payload = format!("({name})");
            decode = "(try .init(from: decoder))";
            bind = "(let value)";
            encode = "\n    try value.encode(to: encoder)";
        }
        cases += &format!("{}case {case}{payload}\n", variant.docs);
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
    block("enum", name, "", &body)
}

/// The camel case name in backticks, which also allow a reserved word.
fn case_name(variant: &Variant) -> String {
    format!("`{}`", RenameRule::CamelCase.apply_to_field(&variant.ident))
}

/// A declaration with `body` indented.
fn block(kind: &str, name: &str, conformances: &str, body: &str) -> String {
    let body = prefix_lines("  ", body);
    format!("public {kind} {name}: {conformances}Codable, Sendable, Equatable {{\n{body}}}\n")
}
