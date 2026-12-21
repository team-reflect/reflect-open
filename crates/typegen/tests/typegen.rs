use expect_test::{expect, expect_file};
use typegen::{Schema, swift, typescript};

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

#[test]
fn rejects_what_the_schema_cannot_hold() {
    let error = |source| schema(source).err().unwrap().to_string();
    expect!["types.rs:1:23: Unknown field: `flatten`. Available values: `default`, `rename`, `skip`, `skip_serializing_if`"]
        .assert_eq(&error("struct Note { #[serde(flatten)] meta: Meta }"));
    expect!["types.rs:1:31: a struct cannot have `tag`"]
        .assert_eq(&error(r#"#[serde(tag = "type")] struct Note {}"#));
    expect!["types.rs:1:21: unsupported type"].assert_eq(&error("struct Note { meta: Meta }"));
}
