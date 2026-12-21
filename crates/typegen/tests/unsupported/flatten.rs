#[derive(Serialize)]
pub struct Note {
    #[serde(flatten)]
    pub meta: Meta,
}
