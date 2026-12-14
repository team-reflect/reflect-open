//! Desktop native dialog arguments.

use serde::Deserialize;

/// A named group of file extensions an open panel offers.
#[derive(Debug, Deserialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
pub struct DialogFilter {
    pub name: String,
    /// Extensions without the leading dot.
    pub extensions: Vec<String>,
}
