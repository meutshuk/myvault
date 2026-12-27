//! Opening a login's website in the browser. The page names an item and which of its saved
//! addresses to open; it never hands over an address, so it cannot make the app open
//! anything else.

use rusqlite::Connection;
use url::Url;

use crate::error::{AppError, Result};
use crate::vault::{self, ItemPayload, VaultSession};

/// The address to open for one of a login's saved websites.
pub fn address(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    index: usize,
) -> Result<String> {
    let ItemPayload::Login { urls, .. } = vault::get_live_item(conn, session, id)? else {
        return Err(AppError::InvalidInput);
    };
    urls.get(index)
        .and_then(|saved| openable(saved))
        .ok_or(AppError::InvalidInput)
}

/// Only `http` and `https`, and never with a user name or password in the address, which
/// would end up in the browser's history. An address saved without a scheme means `https`.
fn openable(saved: &str) -> Option<String> {
    let saved = saved.trim();
    let url = if saved.contains("://") {
        Url::parse(saved)
    } else {
        Url::parse(&format!("https://{saved}"))
    }
    .ok()?;
    let web = matches!(url.scheme(), "http" | "https") && url.has_host();
    let bare = url.username().is_empty() && url.password().is_none();
    (web && bare).then(|| url.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::test_support::{login_item, new_device};
    use crate::trash;

    #[test]
    fn opens_web_addresses_and_assumes_https() {
        for (saved, opened) in [
            (
                "https://example.com/login?a=1",
                "https://example.com/login?a=1",
            ),
            ("http://router.local", "http://router.local/"),
            ("example.com", "https://example.com/"),
            (" localhost:3000/admin ", "https://localhost:3000/admin"),
            ("HTTPS://Example.com", "https://example.com/"),
        ] {
            assert_eq!(openable(saved).as_deref(), Some(opened), "{saved}");
        }
    }

    #[test]
    fn refuses_everything_that_is_not_a_plain_web_address() {
        for saved in [
            "",
            "   ",
            "https://",
            "javascript:alert(1)",
            "javascript://example.com/%0aalert(1)",
            "file:///etc/passwd",
            "data:text/html,hi",
            "mailto:me@example.com",
            "androidapp://com.example",
            "ssh://example.com",
            "https://user:secret@example.com",
            "user@example.com",
        ] {
            assert_eq!(openable(saved), None, "{saved}");
        }
    }

    #[test]
    fn takes_only_addresses_saved_on_a_login_in_use() {
        let device = new_device();
        let mut login = login_item("Example");
        if let ItemPayload::Login { urls, .. } = &mut login {
            *urls = vec!["example.com".into(), "file:///etc/passwd".into()];
        }
        let note: ItemPayload =
            serde_json::from_str(r#"{"type":"note","name":"n","content":"https://a.example"}"#)
                .unwrap();
        let save = |item| vault::save_item(&device.db(), &device.vault(), None, item).unwrap();
        let (id, note) = (save(&login), save(&note));
        let open = |id: &str, index| address(&device.db(), &device.vault(), id, index);

        assert_eq!(open(&id, 0).unwrap(), "https://example.com/");
        assert!(matches!(open(&id, 1), Err(AppError::InvalidInput)));
        assert!(matches!(open(&id, 2), Err(AppError::InvalidInput)));
        assert!(matches!(open(&note, 0), Err(AppError::InvalidInput)));
        assert!(matches!(open("missing", 0), Err(AppError::ItemNotFound)));

        trash::put(&device.db(), &device.vault(), &id, 1_800_000_000).unwrap();
        assert!(matches!(open(&id, 0), Err(AppError::ItemNotFound)));
        device.vault().lock();
        assert!(matches!(open(&id, 0), Err(AppError::Locked)));
    }
}
