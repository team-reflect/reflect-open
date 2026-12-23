//! Reads types from Rust source.

use std::collections::{BTreeMap, HashSet};

use darling::ast::{Data, Fields};
use darling::util::Flag;
use darling::{FromDeriveInput, FromField, FromMeta, FromVariant};
use ident_case::RenameRule;
use proc_macro2::LineColumn;
use quote::ToTokens;
use syn::ext::IdentExt;
use syn::{Attribute, DeriveInput, Error, GenericArgument, Ident, PathArguments};

use crate::{Field, Language, Variant};

/// The parts of a type that a [`Language`] writes. darling rejects every other serde
/// attribute and shape.
#[derive(FromDeriveInput)]
#[darling(
    attributes(serde),
    forward_attrs(doc),
    supports(struct_named, enum_named, enum_unit)
)]
struct TypeInput {
    #[darling(with = docs)]
    attrs: String,
    ident: Ident,
    data: Data<VariantInput, FieldInput>,
    #[darling(default)]
    rename_all: RenameRule,
    #[darling(default)]
    rename_all_fields: RenameRule,
    tag: Option<String>,
}

#[derive(FromVariant)]
#[darling(attributes(serde), forward_attrs(doc))]
struct VariantInput {
    #[darling(with = docs)]
    attrs: String,
    ident: Ident,
    fields: Fields<FieldInput>,
    rename: Option<String>,
}

#[derive(FromField)]
#[darling(attributes(serde), forward_attrs(doc))]
struct FieldInput {
    #[darling(with = docs)]
    attrs: String,
    ident: Option<Ident>,
    ty: syn::Type,
    rename: Option<String>,
    default: Flag,
    skip: Flag,
    skip_serializing_if: Option<String>,
}

struct Generator<'a> {
    language: &'a Language,
    /// The names of the types in the source.
    names: HashSet<String>,
}

/// Writes every struct and enum of `sources`, Rust source by a name for error
/// messages, in `language`. An error is a message that starts with its place in
/// the source.
pub fn generate(sources: &BTreeMap<String, String>, language: &Language) -> Result<String, String> {
    let mut inputs = Vec::new();
    for (source, text) in sources {
        let file = syn::parse_file(text).map_err(at(source))?;
        for item in file.items {
            match item {
                syn::Item::Struct(item) => inputs.push((source, DeriveInput::from(item))),
                syn::Item::Enum(item) => inputs.push((source, item.into())),
                _ => {}
            }
        }
    }
    let names = inputs.iter().map(|(_, input)| input.ident.to_string());
    let generator = Generator {
        language,
        names: names.collect(),
    };
    inputs
        .iter()
        .map(|(source, input)| generator.declaration(input).map_err(at(source)))
        .collect()
}

impl Generator<'_> {
    fn declaration(&self, input: &DeriveInput) -> syn::Result<String> {
        let input = TypeInput::from_derive_input(input).map_err(|error| error.with_span(input))?;
        let name = input.ident.to_string();
        let declaration = match (input.data, input.tag) {
            (Data::Struct(fields), None) => {
                (self.language.structure)(&name, &self.fields(fields, input.rename_all)?)
            }
            (Data::Enum(variants), tag) => {
                let variants = variants.into_iter().map(|variant| {
                    let ident = variant.ident.to_string();
                    let name = variant.rename;
                    Ok(Variant {
                        docs: (self.language.docs)(&variant.attrs),
                        name: name.unwrap_or_else(|| input.rename_all.apply_to_variant(&ident)),
                        ident,
                        fields: self.fields(variant.fields, input.rename_all_fields)?,
                    })
                });
                let variants = variants.collect::<syn::Result<Vec<_>>>()?;
                match tag {
                    Some(tag) => (self.language.tagged)(&name, &tag, &variants),
                    None if variants.iter().all(|variant| variant.fields.is_empty()) => {
                        (self.language.strings)(&name, &variants)
                    }
                    None => {
                        return Err(Error::new_spanned(
                            input.ident,
                            "an enum with data needs `tag`",
                        ));
                    }
                }
            }
            _ => {
                return Err(Error::new_spanned(
                    input.ident,
                    "a struct cannot have `tag`",
                ));
            }
        };
        Ok(format!(
            "\n{}{declaration}",
            (self.language.docs)(&input.attrs)
        ))
    }

    fn fields(&self, fields: Fields<FieldInput>, rule: RenameRule) -> syn::Result<Vec<Field>> {
        let fields = fields.into_iter().filter(|field| !field.skip.is_present());
        fields
            .map(|field| {
                let ident = field.ident.expect("darling accepts named fields only");
                let skip_if = field.skip_serializing_if.as_deref();
                Ok(Field {
                    docs: (self.language.docs)(&field.attrs),
                    name: field
                        .rename
                        .unwrap_or_else(|| rule.apply_to_field(ident.unraw().to_string())),
                    ty: self.resolve(&field.ty, skip_if == Some("Option::is_none"))?,
                    optional: skip_if.is_some() || field.default.is_present(),
                })
            })
            .collect()
    }

    /// `ty` in the output language. With `never_none`, `ty` is `Option<T>` and
    /// the result is `T`: serde omits the `None`, so `null` never appears.
    fn resolve(&self, ty: &syn::Type, never_none: bool) -> syn::Result<String> {
        let mut name = ty.to_token_stream().to_string();
        let mut argument = String::new();
        if let syn::Type::Path(path) = ty
            && let Some(segment) = path.path.segments.last()
        {
            name = segment.ident.to_string();
            if let PathArguments::AngleBracketed(list) = &segment.arguments
                && let Some(GenericArgument::Type(ty)) = list.args.last()
            {
                argument = self.resolve(ty, false)?;
            }
        }
        if never_none {
            return Ok(argument);
        }
        match self.language.types.iter().find(|(rust, _)| *rust == name) {
            Some((_, ty)) if ty.contains("{}") != argument.is_empty() => {
                Ok(ty.replace("{}", &argument))
            }
            None if self.names.contains(&name) && argument.is_empty() => Ok(name),
            _ => Err(Error::new_spanned(ty, "unsupported type")),
        }
    }
}

/// The lines of a doc comment, each with the space that follows `///`.
fn docs(attrs: Vec<Attribute>) -> darling::Result<String> {
    let line = |attr: &Attribute| Ok(String::from_meta(&attr.meta)? + "\n");
    attrs.iter().map(line).collect()
}

fn at(source: &str) -> impl Fn(Error) -> String {
    move |error| {
        let LineColumn { line, column } = error.span().start();
        format!("{source}:{line}:{}: {error}", column + 1)
    }
}
