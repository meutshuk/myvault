use std::time::Duration;

use zeroize::Zeroizing;

use crate::error::{AppError, Result};

pub fn should_clear(current: &str, copied: &str) -> bool {
    current == copied
}

/// Copies a secret and clears it after `clear_after`, but only if the clipboard still
/// holds that secret. Always called from Rust, never from the webview.
#[cfg(not(target_os = "android"))]
pub fn copy_secret(_app: &tauri::AppHandle, text: &str, clear_after: Duration) -> Result<()> {
    let mut clipboard = arboard::Clipboard::new().map_err(|_| AppError::Clipboard)?;
    clipboard
        .set_text(text.to_string())
        .map_err(|_| AppError::Clipboard)?;

    let copied = Zeroizing::new(text.to_string());
    std::thread::spawn(move || {
        std::thread::sleep(clear_after);
        if let Ok(mut clipboard) = arboard::Clipboard::new() {
            if let Ok(current) = clipboard.get_text() {
                if should_clear(&current, &copied) {
                    let _ = clipboard.clear();
                }
            }
        }
    });
    Ok(())
}

/// Android has no `arboard`, so this goes through the Tauri clipboard plugin from Rust.
/// `write_secret` marks the clip as sensitive (Android 13+), so the system keeps its text
/// out of the clipboard preview and other places a clip is shown.
#[cfg(target_os = "android")]
pub fn copy_secret(app: &tauri::AppHandle, text: &str, clear_after: Duration) -> Result<()> {
    use tauri_plugin_clipboard_manager::ClipboardExt;

    app.clipboard()
        .write_secret(text.to_string())
        .map_err(|_| AppError::Clipboard)?;

    let copied = Zeroizing::new(text.to_string());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(clear_after);
        if let Ok(current) = app.clipboard().read_text() {
            if should_clear(&current, &copied) {
                let _ = app.clipboard().clear();
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clears_only_when_clipboard_still_holds_the_secret() {
        assert!(should_clear("s3cret", "s3cret"));
        assert!(!should_clear("something else", "s3cret"));
        assert!(!should_clear("", "s3cret"));
    }
}
