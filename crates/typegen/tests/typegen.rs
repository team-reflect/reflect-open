use std::collections::BTreeMap;

use expect_test::{expect, expect_file};
use typegen::{Language, SWIFT, TYPESCRIPT};

fn generate(source: &str, language: &Language) -> typegen::Result<String> {
    let sources = BTreeMap::from([("types.rs".into(), source.into())]);
    typegen::generate(&sources, language)
}

#[test]
fn writes_typescript_and_swift() {
    let source = include_str!("wire/types.rs");
    expect_file!["./wire/types.ts.snap"].assert_eq(&generate(source, &TYPESCRIPT).unwrap());
    expect_file!["./wire/types.swift.snap"].assert_eq(&generate(source, &SWIFT).unwrap());
}

#[test]
fn rejects_what_it_cannot_write() {
    let errors = [
        "struct Note { #[serde(flatten)] meta: Meta }",
        r#"#[serde(tag = "type")] struct Note {}"#,
        "enum Note { Text { text: String } }",
        "struct Note { meta: Value }",
    ]
    .map(|source| generate(source, &SWIFT).unwrap_err().to_string());
    expect![[r#"
        types.rs:1:23: Unknown field: `flatten`. Available values: `default`, `rename`, `skip`, `skip_serializing_if`
        types.rs:1:31: a struct cannot have `tag`
        types.rs:1:6: an enum with data needs `tag`
        types.rs:1:21: unsupported type"#]]
    .assert_eq(&errors.join("\n"));
}
