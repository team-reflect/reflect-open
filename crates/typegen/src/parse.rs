//! Reads a schema from Rust source.

use std::collections::HashMap;
use std::path::Path;

use syn::ext::IdentExt;
use syn::punctuated::Punctuated;
use syn::{
    Attribute, Error, Expr, ExprLit, GenericArgument, Lit, LitStr, Meta, PathArguments, Token,
};

use crate::{Field, Item, Result, Schema, Shape, Type, Variant};

impl Schema {
    /// Reads every type that derives `Serialize` or `Deserialize` from the
    /// `.rs` files in `dir`.
    pub fn read(dir: &Path) -> Result<Self> {
        let mut schema = Self::default();
        let mut sources = Vec::new();
        for entry in std::fs::read_dir(dir)? {
            let path = entry?.path();
            if path.extension().is_none_or(|extension| extension != "rs") {
                continue;
            }
            let file =
                syn::parse_file(&std::fs::read_to_string(&path)?).map_err(|e| at(&path, &e))?;
            for item in file.items {
                let input = match item {
                    syn::Item::Struct(item) => syn::DeriveInput::from(item),
                    syn::Item::Enum(item) => item.into(),
                    syn::Item::Type(item) => {
                        schema.aliases.insert(item.ident.to_string(), *item.ty);
                        continue;
                    }
                    _ => continue,
                };
                if derives_serde(&input.attrs).map_err(|e| at(&path, &e))? {
                    schema.names.insert(input.ident.to_string());
                    sources.push((path.clone(), input));
                }
            }
        }
        for (path, input) in sources {
            schema
                .items
                .push(schema.item(input).map_err(|e| at(&path, &e))?);
        }
        schema.items.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(schema)
    }

    /// The type that `source` names in the schema, such as `Option<Note>`.
    pub fn ty(&self, source: &str) -> Result<Type> {
        let ty = syn::parse_str(source)?;
        self.resolve(&ty)
            .map_err(|error| format!("`{source}`: {error}").into())
    }

    fn item(&self, input: syn::DeriveInput) -> syn::Result<Item> {
        if !input.generics.params.is_empty() {
            return Err(Error::new_spanned(
                input.generics,
                "generic types are not supported",
            ));
        }
        let serde = Serde::read(&input.attrs)?;
        let rule = serde.get("rename_all");
        let shape = match input.data {
            syn::Data::Enum(data) => {
                let variants = data.variants.into_iter().map(|variant| {
                    let own = Serde::read(&variant.attrs)?;
                    if serde.get("tag").is_none() && !variant.fields.is_empty() {
                        return Err(Error::new_spanned(variant, "an enum with data needs `tag`"));
                    }
                    Ok(Variant {
                        docs: docs(&variant.attrs),
                        name: own.name(&variant.ident, rule)?,
                        fields: self.fields(variant.fields, serde.get("rename_all_fields"))?,
                        ident: variant.ident.to_string(),
                    })
                });
                Shape::Enum {
                    variants: variants.collect::<syn::Result<_>>()?,
                    tag: serde.get("tag").map(Into::into),
                }
            }
            syn::Data::Struct(data) => Shape::Struct(self.fields(data.fields, rule)?),
            syn::Data::Union(_) => unreachable!("serde rejects unions"),
        };
        Ok(Item {
            docs: docs(&input.attrs),
            name: input.ident.to_string(),
            shape,
        })
    }

    fn fields(&self, fields: syn::Fields, rule: Option<&str>) -> syn::Result<Vec<Field>> {
        let mut out = Vec::new();
        for field in fields {
            let Some(ident) = &field.ident else {
                return Err(Error::new_spanned(field, "tuple fields are not supported"));
            };
            let serde = Serde::read(&field.attrs)?;
            if serde.get("skip").is_some() {
                continue;
            }
            let skip_if = serde.get("skip_serializing_if");
            let ty = match self.resolve(&field.ty)? {
                // Serde omits the `None`, so `null` never appears.
                Type::Nullable(ty) if skip_if == Some("Option::is_none") => *ty,
                ty => ty,
            };
            out.push(Field {
                docs: docs(&field.attrs),
                name: serde.name(ident, rule)?,
                ty,
                optional: skip_if.or(serde.get("default")).is_some(),
            });
        }
        Ok(out)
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
            "u8" | "u16" | "u32" | "u64" | "usize" | "i8" | "i16" | "i32" | "i64" | "isize"
            | "f32" | "f64" => Type::Number(name),
            "Value" => Type::Json,
            "Option" => Type::Nullable(argument()?),
            "Vec" => Type::List(argument()?),
            "Map" | "HashMap" | "BTreeMap" => Type::Map(argument()?),
            _ if self.names.contains(&name) => Type::Named(name),
            _ => return self.resolve(self.aliases.get(&name).ok_or_else(unsupported)?),
        })
    }
}

/// The serde attributes of a type, a variant or a field, by name.
struct Serde(HashMap<String, String>);

impl Serde {
    const SUPPORTED: [&str; 7] = [
        "default",
        "rename",
        "rename_all",
        "rename_all_fields",
        "skip",
        "skip_serializing_if",
        "tag",
    ];

    fn read(attrs: &[Attribute]) -> syn::Result<Self> {
        let mut serde = HashMap::new();
        for attr in attrs.iter().filter(|attr| attr.path().is_ident("serde")) {
            attr.parse_nested_meta(|meta| {
                let name = meta.path.require_ident()?.to_string();
                if !Self::SUPPORTED.contains(&name.as_str()) {
                    return Err(meta.error("unsupported serde attribute"));
                }
                let has_value = meta.input.peek(Token![=]);
                let value = has_value.then(|| meta.value()?.parse::<LitStr>());
                serde.insert(
                    name,
                    value
                        .transpose()?
                        .map_or_else(String::new, |text| text.value()),
                );
                Ok(())
            })?;
        }
        Ok(Self(serde))
    }

    fn get(&self, name: &str) -> Option<&str> {
        self.0.get(name).map(String::as_str)
    }

    /// The JSON name of `ident`: its `rename`, or `ident` under `rule`.
    fn name(&self, ident: &syn::Ident, rule: Option<&str>) -> syn::Result<String> {
        let name = ident.unraw().to_string();
        Ok(match (self.get("rename"), rule) {
            (Some(rename), _) => rename.into(),
            (None, None) => name,
            (None, Some("camelCase")) => camel_case(&name),
            (None, Some("lowercase")) => name.to_lowercase(),
            (None, Some("kebab-case")) => {
                let dash = |c: char| {
                    if c.is_uppercase() {
                        format!("-{c}")
                    } else {
                        c.into()
                    }
                };
                let dashed: String = name.chars().map(dash).collect();
                dashed.trim_start_matches('-').to_lowercase()
            }
            (None, Some(_)) => return Err(Error::new_spanned(ident, "unsupported rename rule")),
        })
    }
}

fn derives_serde(attrs: &[Attribute]) -> syn::Result<bool> {
    for attr in attrs.iter().filter(|attr| attr.path().is_ident("derive")) {
        let derives = attr.parse_args_with(Punctuated::<syn::Path, Token![,]>::parse_terminated)?;
        if derives
            .iter()
            .filter_map(|path| path.segments.last())
            .any(|segment| segment.ident == "Serialize" || segment.ident == "Deserialize")
        {
            return Ok(true);
        }
    }
    Ok(false)
}

fn docs(attrs: &[Attribute]) -> String {
    let lines = attrs.iter().filter_map(|attr| match &attr.meta {
        Meta::NameValue(meta) if meta.path.is_ident("doc") => match &meta.value {
            Expr::Lit(ExprLit {
                lit: Lit::Str(text),
                ..
            }) => {
                let text = text.value();
                Some(text.strip_prefix(' ').unwrap_or(&text).to_owned())
            }
            _ => None,
        },
        _ => None,
    });
    lines.collect::<Vec<_>>().join("\n")
}

/// `ident`, in snake_case or PascalCase, in camelCase.
pub fn camel_case(ident: &str) -> String {
    let mut out = String::new();
    for word in ident.split('_') {
        let mut chars = word.chars();
        match chars.next() {
            Some(first) if out.is_empty() => out.extend(first.to_lowercase()),
            Some(first) => out.extend(first.to_uppercase()),
            None => {}
        }
        out.extend(chars);
    }
    out
}

fn at(path: &Path, error: &Error) -> String {
    let start = error.span().start();
    format!(
        "{}:{}:{}: {error}",
        path.display(),
        start.line,
        start.column + 1
    )
}
