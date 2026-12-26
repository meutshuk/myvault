use tauri::{AppHandle, State};
use zeroize::Zeroizing;

use super::attachments::{choose_save_target, write_target};
use crate::error::{AppError, Result};
use crate::impex::{self, ImportSummary};
use crate::state::AppState;
use crate::storage;
use crate::vault::{self, ItemPayload};

/// Every live item with its id, folders and the trash included.
fn get_all_decrypted_items(state: &AppState) -> Result<Vec<(String, ItemPayload)>> {
    let conn = state.db();
    let session = state.vault();
    let records = storage::list_items(&conn, false)?;
    let mut items = Vec::with_capacity(records.len());
    for record in records {
        if !record.deleted {
            let payload = vault::get_item(&conn, &session, &record.id)?;
            items.push((record.id, payload));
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

/// The items in use, for another app to read: not the trash, and no old passwords.
#[tauri::command]
pub fn vault_export_csv(state: State<AppState>) -> Result<String> {
    state.touch();
    export_csv(&state)
}

fn export_csv(state: &AppState) -> Result<String> {
    let items: Vec<ItemPayload> = get_all_decrypted_items(state)?
        .into_iter()
        .map(|(_, item)| item)
        .filter(|item| !vault::in_trash(item))
        .collect();
    impex::export_csv(&items)
}

/// Saves text the person is about to keep: asks where, then writes it. `false` if they
/// closed the dialog. Android's save dialog answers with a `content://` address that the
/// webview cannot download to, so Android exports go through here instead of a download.
async fn save_text(
    app: AppHandle,
    file_name: String,
    text: Zeroizing<String>,
    owner_only: bool,
) -> Result<bool> {
    let Some(target) = choose_save_target(&app, "Save export", &file_name).await else {
        return Ok(false);
    };
    let writer = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        write_target(&writer, target, text.as_bytes(), owner_only)
    })
    .await
    .map_err(|_| AppError::Internal)??;
    Ok(true)
}

/// The encrypted backup, saved where the person chooses.
#[tauri::command]
pub async fn vault_export_encrypted_save(
    app: AppHandle,
    state: State<'_, AppState>,
    passphrase: String,
    file_name: String,
) -> Result<bool> {
    let json = Zeroizing::new(vault_export_encrypted(state.clone(), passphrase)?);
    save_text(app, file_name, json, false).await
}

/// The plaintext CSV, saved where the person chooses (readable by them alone where the
/// system has file modes).
#[tauri::command]
pub async fn vault_export_csv_save(
    app: AppHandle,
    state: State<'_, AppState>,
    file_name: String,
) -> Result<bool> {
    let csv = Zeroizing::new(vault_export_csv(state.clone())?);
    save_text(app, file_name, csv, true).await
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
    let entries = match format.as_str() {
        "myvault" => {
            let pass = passphrase.ok_or(AppError::InvalidInput)?;
            impex::import_encrypted(&content, pass.as_bytes())?
        }
        "bitwarden" => impex::import_bitwarden_json(&content)?,
        "1password" => impex::without_ids(impex::import_1password_csv(&content)?),
        _ => return Err(AppError::InvalidInput),
    };

    let summary = ImportSummary::from_entries(&entries);
    {
        let conn = state.db();
        let session = state.vault();
        vault::import_items(&conn, &session, entries)?;
    }

    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::SCHEMA_VERSION;
    use crate::vault::{ItemMeta, SshAuth};

    fn sample_login(name: &str) -> ItemPayload {
        ItemPayload::Login {
            schema_version: SCHEMA_VERSION,
            totp: String::new(),
            meta: Default::default(),
            name: name.to_string(),
            username: "user@example.com".to_string(),
            password: "s3cret-password".to_string(),
            urls: vec!["https://example.com".to_string()],
            notes: "Some notes".to_string(),
        }
    }

    fn unlocked() -> (rusqlite::Connection, vault::VaultSession) {
        let conn = storage::open_in_memory().unwrap();
        let mut session = vault::VaultSession::default();
        vault::create(&conn, b"master-password-123").unwrap();
        vault::unlock(&conn, &mut session, b"master-password-123").unwrap();
        (conn, session)
    }

    fn export_all(conn: &rusqlite::Connection, session: &vault::VaultSession) -> String {
        let mut items = Vec::new();
        for record in storage::list_items(conn, false).unwrap() {
            items.push((
                record.id.clone(),
                vault::get_item(conn, session, &record.id).unwrap(),
            ));
        }
        impex::export_encrypted(&items, b"backup-pass").unwrap()
    }

    #[test]
    fn export_and_import_flow() {
        let (conn, session) = unlocked();
        vault::save_item(&conn, &session, None, &sample_login("Item 1")).unwrap();
        let exported_json = export_all(&conn, &session);

        // Import into another vault.
        let (conn2, session2) = unlocked();
        let entries = impex::import_encrypted(&exported_json, b"backup-pass").unwrap();
        vault::import_items(&conn2, &session2, entries).unwrap();

        let records2 = storage::list_items(&conn2, false).unwrap();
        assert_eq!(records2.len(), 1);
        let decrypted2 = vault::get_item(&conn2, &session2, &records2[0].id).unwrap();
        assert_eq!(decrypted2.name(), "Item 1");
    }

    #[test]
    fn the_trash_and_old_passwords_are_in_a_backup_but_not_in_a_csv() {
        let state = crate::commands::test_support::new_device();
        let mut login = sample_login("GitHub");
        let save = |id: Option<String>, payload: &ItemPayload| {
            vault::save_edited_item(&state.db(), &state.vault(), id, payload).unwrap()
        };
        let id = save(None, &login);
        if let ItemPayload::Login { password, .. } = &mut login {
            *password = "second-password".into();
        }
        save(Some(id.clone()), &login);
        let old = save(None, &sample_login("Old site"));
        crate::trash::put(&state.db(), &state.vault(), &old, 1_800_000_000).unwrap();

        let csv = export_csv(&state).unwrap();
        assert!(csv.contains("GitHub") && csv.contains("second-password"));
        assert!(!csv.contains("Old site") && !csv.contains("s3cret-password"));

        let backup =
            impex::export_encrypted(&get_all_decrypted_items(&state).unwrap(), b"backup-pass")
                .unwrap();
        let entries = impex::import_encrypted(&backup, b"backup-pass").unwrap();
        let summary = ImportSummary::from_entries(&entries);
        assert_eq!((summary.total, summary.logins, summary.trashed), (1, 1, 1));

        let (conn, session) = unlocked();
        vault::import_items(&conn, &session, entries).unwrap();
        let live = vault::list_items(&conn, &session).unwrap();
        assert_eq!(live.len(), 1);
        let dates = vault::old_password_dates(&conn, &session, &live[0].id).unwrap();
        let password = vault::old_password(&conn, &session, &live[0].id, dates[0]).unwrap();
        assert_eq!(password, "s3cret-password");
        let trash = crate::trash::list(&conn, &session, 0).unwrap();
        assert_eq!(trash[0].item.name, "Old site");
        assert_eq!(trash[0].days_left, 30, "a full thirty days from the import");
    }

    #[test]
    fn a_restored_backup_keeps_folders_and_links_between_items() {
        let (conn, session) = unlocked();
        let folder = vault::save_folder(&conn, &session, None, "Work").unwrap();
        let mut login = sample_login("GitHub");
        *login.meta_mut().unwrap() = ItemMeta {
            favorite: true,
            folder_id: Some(folder.clone()),
            ..ItemMeta::default()
        };
        let login_id = vault::save_item(&conn, &session, None, &login).unwrap();
        let host = ItemPayload::SshHost {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: "prod".to_string(),
            hostname: "10.0.0.5".to_string(),
            port: 22,
            username: "deploy".to_string(),
            auth: SshAuth::Password {
                login_item_id: login_id,
            },
            host_keys: vec![],
            notes: String::new(),
        };
        vault::save_item(&conn, &session, None, &host).unwrap();
        let exported = export_all(&conn, &session);

        let (conn2, session2) = unlocked();
        let entries = impex::import_encrypted(&exported, b"backup-pass").unwrap();
        let summary = ImportSummary::from_entries(&entries);
        assert_eq!((summary.folders, summary.total), (1, 2));
        vault::import_items(&conn2, &session2, entries).unwrap();

        let folders = vault::list_folders(&conn2, &session2).unwrap();
        assert_eq!(folders.len(), 1);
        assert_eq!(folders[0].name, "Work");

        let index = vault::list_items(&conn2, &session2).unwrap();
        let login_entry = index.iter().find(|entry| entry.name == "GitHub").unwrap();
        assert!(login_entry.favorite);
        assert_eq!(
            login_entry.folder_id.as_deref(),
            Some(folders[0].id.as_str())
        );

        // The host points at the restored login, not at the old id.
        let host_entry = index.iter().find(|entry| entry.name == "prod").unwrap();
        let restored = vault::get_item(&conn2, &session2, &host_entry.id).unwrap();
        match restored {
            ItemPayload::SshHost {
                auth: SshAuth::Password { login_item_id },
                ..
            } => assert_eq!(login_item_id, login_entry.id),
            other => panic!("expected an ssh host, got {other:?}"),
        }
    }
}
