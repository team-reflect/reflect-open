use std::{env, path::Path};

fn main() {
    println!("cargo:rerun-if-changed=binaries");
    // Tests and checks run without the sidecars.
    if env::var("PROFILE").as_deref() == Ok("debug") && !Path::new("binaries").exists() {
        // SAFETY: no other thread is running.
        unsafe { env::set_var("TAURI_CONFIG", r#"{"bundle":{"externalBin":null}}"#) };
    }
    tauri_build::build();
}
