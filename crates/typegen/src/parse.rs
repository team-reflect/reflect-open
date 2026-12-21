//! Reads a schema from Rust source.

use darling::ast::{Data, Fields};
use darling::util::Flag;
use darling::{FromDeriveInput, FromField, FromMeta, FromVariant};
use ident_case::RenameRule;
use proc_macro2::LineColumn;
use syn::ext::IdentExt;
use syn::{Attribute, DeriveInput, Error, GenericArgument, Ident, PathArguments};

use crate::{Field, Item, Result, Schema, Shape, Type, Variant};

/// The parts of a type that the schema holds. darling rejects every other
/// serde attribute and shape.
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

impl Schema {
    /// Adds every struct and enum of `sources`, pairs of a name for error
    /// messages and Rust source.
    pub fn add<'a>(&mut self, sources: impl IntoIterator<Item = (&'a str, &'a str)>) -> Result<()> {
        let mut inputs = Vec::new();
        for (source, text) in sources {
            let file = syn::parse_file(text).map_err(|error| at(source, &error))?;
            for item in file.items {
                let input = match item {
                    syn::Item::Struct(item) => DeriveInput::from(item),
                    syn::Item::Enum(item) => item.into(),
                    _ => continue,
                };
                self.names.insert(input.ident.to_string());
                inputs.push((source, input));
            }
        }
        for (source, input) in inputs {
            let item = self.item(&input).map_err(|error| at(source, &error))?;
            self.items.push(item);
        }
        Ok(())
    }

    fn item(&self, input: &DeriveInput) -> syn::Result<Item> {
        let input = TypeInput::from_derive_input(input)?;
        let shape = match input.data {
            Data::Struct(_) if input.tag.is_some() => {
                return Err(Error::new_spanned(
                    input.ident,
                    "a struct cannot have `tag`",
                ));
            }
            Data::Struct(fields) => Shape::Struct(self.fields(fields, input.rename_all)?),
            Data::Enum(variants) => {
                let variants = variants.into_iter().map(|variant| {
                    if input.tag.is_none() && !variant.fields.is_empty() {
                        return Err(Error::new_spanned(
                            variant.ident,
                            "an enum with data needs `tag`",
                        ));
                    }
                    let ident = variant.ident.to_string();
                    Ok(Variant {
                        docs: variant.attrs,
                        name: variant
                            .rename
                            .unwrap_or_else(|| input.rename_all.apply_to_variant(&ident)),
                        ident,
                        fields: self.fields(variant.fields, input.rename_all_fields)?,
                    })
                });
                Shape::Enum {
                    variants: variants.collect::<syn::Result<_>>()?,
                    tag: input.tag,
                }
            }
        };
        Ok(Item {
            docs: input.attrs,
            name: input.ident.to_string(),
            shape,
        })
    }

    fn fields(&self, fields: Fields<FieldInput>, rule: RenameRule) -> syn::Result<Vec<Field>> {
        let fields = fields.into_iter().filter(|field| !field.skip.is_present());
        fields
            .map(|field| {
                let skip_if = field.skip_serializing_if.as_deref();
                let ty = match self.resolve(&field.ty)? {
                    // Serde omits the `None`, so `null` never appears.
                    Type::Nullable(ty) if skip_if == Some("Option::is_none") => *ty,
                    ty => ty,
                };
                let ident = field.ident.expect("darling accepts named fields only");
                Ok(Field {
                    docs: field.attrs,
                    optional: skip_if.is_some() || field.default.is_present(),
                    name: field
                        .rename
                        .unwrap_or_else(|| rule.apply_to_field(ident.unraw().to_string())),
                    ty,
                })
            })
            .collect()
    }

    fn resolve(&self, ty: &syn::Type) -> syn::Result<Type> {
        let unsupported = || Error::new_spanned(ty, "unsupported type");
        let path = match ty {
            syn::Type::Tuple(tuple) if tuple.elems.is_empty() => return Ok(Type::Unit),
            syn::Type::Path(path) => path.path.segments.last().ok_or_else(unsupported)?,
            _ => return Err(unsupported()),
        };
        // The last argument: the item of a list, the value of a map.
        let argument = || match &path.arguments {
            PathArguments::AngleBracketed(list) => match list.args.last() {
                Some(GenericArgument::Type(ty)) => self.resolve(ty).map(Box::new),
                _ => Err(unsupported()),
            },
            _ => Err(unsupported()),
        };
        let name = path.ident.to_string();
        Ok(match name.as_str() {
            "bool" => Type::Bool,
            "String" => Type::String,
            "u16" | "u32" | "u64" | "usize" | "i64" | "isize" | "f32" | "f64" => Type::Number(name),
            "Value" => Type::Json,
            "Option" => Type::Nullable(argument()?),
            "Vec" => Type::List(argument()?),
            "Map" | "BTreeMap" => Type::Map(argument()?),
            _ if self.names.contains(&name) => Type::Named(name),
            _ => return Err(unsupported()),
        })
    }
}

fn docs(attrs: Vec<Attribute>) -> darling::Result<String> {
    let lines = attrs.iter().map(|attr| {
        let line = String::from_meta(&attr.meta)?;
        Ok(line.strip_prefix(' ').unwrap_or(&line).to_owned())
    });
    Ok(lines.collect::<darling::Result<Vec<_>>>()?.join("\n"))
}

fn at(source: &str, error: &Error) -> String {
    let LineColumn { line, column } = error.span().start();
    format!("{source}:{line}:{}: {error}", column + 1)
}
