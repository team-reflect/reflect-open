use std::collections::BTreeMap;

use expect_test::expect;
use typegen::SWIFT;

#[test]
fn rejects_what_it_cannot_write() {
    let errors = [
        "struct Note { #[serde(flatten)] meta: Meta }",
        r#"#[serde(tag = "type")] struct Note {}"#,
        "enum Note { Text { text: String } }",
        "struct Note { meta: Value }",
        "struct Note { tags: Vec }",
        "struct Note(u32);",
    ]
    .map(|source| {
        let sources = BTreeMap::from([("types.rs".into(), source.into())]);
        typegen::generate(&sources, &SWIFT).unwrap_err()
    });
    expect![[r#"
        types.rs:1:23: Unknown field: `flatten`. Available values: `default`, `rename`, `skip`, `skip_serializing_if`
        types.rs:1:31: a struct cannot have `tag`
        types.rs:1:6: an enum with data needs `tag`
        types.rs:1:21: unsupported type
        types.rs:1:21: unsupported type
        types.rs:1:1: Unsupported shape `one unnamed field`. Expected named fields."#]]
    .assert_eq(&errors.join("\n"));
}
