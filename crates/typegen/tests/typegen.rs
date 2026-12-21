use std::path::Path;

use expect_test::{expect, expect_file};
use serde_json::json;
use typegen::{Schema, swift, typescript};

#[path = "wire/types.rs"]
#[allow(dead_code)]
mod types;

fn read(dir: &str) -> typegen::Result<Schema> {
    Schema::read(
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join(dir),
    )
}

#[test]
fn renders_typescript() {
    expect_file!["./wire/types.gen.ts"].assert_eq(&typescript(&read("wire").unwrap()));
}

#[test]
fn renders_swift() {
    let types = swift(&read("wire").unwrap()).unwrap();
    expect_file!["./wire/types.gen.swift"]
        .assert_eq(&format!("// swift-format-ignore-file\n{types}"));
}

/// The names in `wire/types.gen.ts` and `wire/types.gen.swift` are the ones serde
/// writes.
#[test]
fn matches_serde() {
    use types::{Change, Note, Place};
    let new_note = Note {
        note_path: "a.md".into(),
        size_bytes: 1,
        score: None,
        r#default: None,
        tags: Vec::new(),
        places: [("a".into(), Place::LocalDisk), ("b".into(), Place::Other)].into(),
        cached: true,
    };
    let change = Change::NoteSaved {
        new_note,
        parent: None,
    };
    assert_eq!(
        serde_json::to_value([change, Change::AllGone]).unwrap(),
        json!([
            {
                "kind": "noteSaved",
                "newNote": {
                    "notePath": "a.md",
                    "sizeBytes": 1,
                    "score": null,
                    "tags": [],
                    "places": { "a": "local-disk", "b": "x:other" },
                },
                "parent": null,
            },
            { "kind": "allGone" },
        ])
    );
}

#[test]
fn rejects_what_the_schema_cannot_hold() {
    let error = read("unsupported").err().unwrap().to_string();
    let (_, error) = error.rsplit_once('/').unwrap();
    expect!["flatten.rs:3:13: unsupported serde attribute"].assert_eq(error);
}
