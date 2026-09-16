use std::time::Duration;

use zeroize::Zeroizing;

use crate::error::{AppError, Result};

pub fn should_clear(current: &str, copied: &str) -> bool {
    current == copied
}

pub fn copy_secret(text: &str, clear_after: Duration) -> Result<()> {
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
