use std::path::PathBuf;

fn main() {
    if let Some(url) = sync_url() {
        println!("cargo:rustc-env=MYVAULT_SYNC_URL={url}");
    }
    println!("cargo:rerun-if-changed=../../../.env");
    println!("cargo:rerun-if-env-changed=MYVAULT_SYNC_URL");
    tauri_build::build()
}

fn sync_url() -> Option<String> {
    if let Ok(value) = std::env::var("MYVAULT_SYNC_URL") {
        let value = value.trim().to_string();
        if !value.is_empty() {
            return Some(value);
        }
    }
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").ok()?);
    let contents = std::fs::read_to_string(manifest_dir.join("../../../.env")).ok()?;
    for line in contents.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key.trim() == "MYVAULT_SYNC_URL" {
            let value = value.trim().trim_matches(['"', '\'']).trim();
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}
