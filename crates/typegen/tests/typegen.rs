use expect_test::{expect, expect_file};
use serde_json::json;
use typegen::{Schema, swift, typescript};

#[path = "wire/types.rs"]
#[allow(dead_code)]
mod types;

fn schema(source: &str) -> typegen::Result<Schema> {
    let mut schema = Schema::default();
    schema.add([("types.rs", source)])?;
    Ok(schema)
}

#[test]
fn renders_typescript_and_swift() {
    let schema = schema(include_str!("wire/types.rs")).unwrap();
    expect_file!["./wire/types.ts.snap"].assert_eq(&typescript(&schema));
    expect_file!["./wire/types.swift.snap"].assert_eq(&swift(&schema).unwrap());
}

/// The names in the rendered files are the ones serde writes.
#[test]
fn matches_serde() {
    let new_note = types::Note {
        note_path: "a.md".into(),
        size_bytes: 1,
        score: None,
        r#default: None,
        tags: Vec::new(),
        places: [("a".into(), types::Place::LocalDisk)].into(),
        cached: true,
    };
    let change = types::Change::NoteSaved { new_note };
    let note = json!({
        "notePath": "a.md",
        "sizeBytes": 1,
        "score": null,
        "tags": [],
        "places": { "a": "local-disk" },
    });
    assert_eq!(
        serde_json::to_value(change).unwrap(),
        json!({ "kind": "noteSaved", "newNote": note })
    );
}

#[test]
fn rejects_what_the_schema_cannot_hold() {
    let error = |source| schema(source).err().unwrap().to_string();
    expect!["types.rs:1:23: Unknown field: `flatten`. Available values: `default`, `rename`, `skip`, `skip_serializing_if`"]
        .assert_eq(&error("struct Note { #[serde(flatten)] meta: Meta }"));
    expect!["types.rs:1:21: unsupported type"].assert_eq(&error("struct Note { meta: Meta }"));
}
