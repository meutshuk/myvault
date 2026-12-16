use tauri::State;
use zeroize::Zeroizing;

use crate::error::{AppError, Result};
use crate::impex::{self, ImportSummary};
use crate::state::AppState;
use crate::storage;
use crate::vault::{self, ItemPayload};

fn get_all_decrypted_items(state: &AppState) -> Result<Vec<ItemPayload>> {
    let conn = state.db();
    let session = state.vault();
    let records = storage::list_items(&conn, false)?;
    let mut items = Vec::with_capacity(records.len());
    for record in records {
        if !record.deleted {
            items.push(vault::get_item(&conn, &session, &record.id)?);
        }
    }
    Ok(items)
}

#[tauri::command]
pub fn vault_export_encrypted(state: State<AppState>, passphrase: String) -> Result<String> {
    state.touch();
    let passphrase = Zeroizing::new(passphrase);
    let items = get_all_decrypted_items(&state)?;
    impex::export_encrypted(&items, passphrase.as_bytes())
}

#[tauri::command]
pub fn vault_export_csv(state: State<AppState>) -> Result<String> {
    state.touch();
    let items = get_all_decrypted_items(&state)?;
    impex::export_csv(&items)
}

#[tauri::command]
pub fn vault_import(
    state: State<AppState>,
    format: String,
    content: String,
    passphrase: Option<String>,
) -> Result<ImportSummary> {
    state.touch();
    let passphrase = passphrase.map(Zeroizing::new);
    let items = match format.as_str() {
        "myvault" => {
            let pass = passphrase.ok_or(AppError::InvalidInput)?;
            impex::import_encrypted(&content, pass.as_bytes())?
        }
        "bitwarden" => impex::import_bitwarden_json(&content)?,
        "1password" => impex::import_1password_csv(&content)?,
        _ => return Err(AppError::InvalidInput),
    };

    let summary = ImportSummary::from_items(&items);
    {
        let conn = state.db();
        let session = state.vault();
        for item in &items {
            vault::save_item(&conn, &session, None, item)?;
        }
    }

    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::SCHEMA_VERSION;
    use crate::vault;

    fn sample_login(name: &str) -> ItemPayload {
        ItemPayload::Login {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: name.to_string(),
            username: "user@example.com".to_string(),
            password: "s3cret-password".to_string(),
            urls: vec!["https://example.com".to_string()],
            notes: "Some notes".to_string(),
        }
    }

    #[test]
    fn export_and_import_flow() {
        let conn = storage::open_in_memory().unwrap();
        let mut session = vault::VaultSession::default();
        vault::create(&conn, b"master-password-123").unwrap();
        vault::unlock(&conn, &mut session, b"master-password-123").unwrap();

        let item1 = sample_login("Item 1");
        vault::save_item(&conn, &session, None, &item1).unwrap();

        // Test export encrypted
        let records = storage::list_items(&conn, false).unwrap();
        assert_eq!(records.len(), 1);
        let decrypted = vault::get_item(&conn, &session, &records[0].id).unwrap();
        let exported_json = impex::export_encrypted(&[decrypted], b"backup-pass").unwrap();

        // Test import into another vault
        let conn2 = storage::open_in_memory().unwrap();
        let mut session2 = vault::VaultSession::default();
        vault::create(&conn2, b"master-password-456").unwrap();
        vault::unlock(&conn2, &mut session2, b"master-password-456").unwrap();

        let imported_items = impex::import_encrypted(&exported_json, b"backup-pass").unwrap();
        assert_eq!(imported_items.len(), 1);
        vault::save_item(&conn2, &session2, None, &imported_items[0]).unwrap();

        let records2 = storage::list_items(&conn2, false).unwrap();
        assert_eq!(records2.len(), 1);
        let decrypted2 = vault::get_item(&conn2, &session2, &records2[0].id).unwrap();
        assert_eq!(decrypted2.name(), "Item 1");
    }
}
