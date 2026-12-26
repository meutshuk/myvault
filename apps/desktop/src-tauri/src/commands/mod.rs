use std::time::Duration;

use tauri::State;
use zeroize::Zeroizing;

use crate::clipboard;
use crate::error::Result;
use crate::generator::{self, PasswordOptions};
use crate::state::{persist_settings, AppState, Settings};
use crate::totp::TotpCode;
use crate::vault::{self, FolderEntry, ItemIndexEntry, ItemPayload, VaultStatus};

pub mod attachments;
pub mod autofill;
pub mod delete_account;
pub mod device_unlock;
pub mod impex;
pub mod old_passwords;
pub mod password;
pub mod recovery;
pub mod reset_password;
pub mod ssh;
pub mod sync;
mod sync_attachments;
#[cfg(test)]
pub(crate) mod test_support;
pub mod trash;
pub mod update;

#[tauri::command]
pub fn vault_status(state: State<AppState>) -> Result<VaultStatus> {
    let conn = state.db();
    let session = state.vault();
    vault::status(&conn, &session)
}

#[tauri::command]
pub fn vault_create(state: State<AppState>, password: String) -> Result<()> {
    let password = Zeroizing::new(password);
    let conn = state.db();
    vault::create(&conn, password.as_bytes())?;
    let mut session = state.vault();
    vault::unlock(&conn, &mut session, password.as_bytes())?;
    state.touch();
    Ok(())
}

#[tauri::command]
pub fn vault_unlock(app: tauri::AppHandle, state: State<AppState>, password: String) -> Result<()> {
    let password = Zeroizing::new(password);
    let conn = state.db();
    let mut session = state.vault();
    vault::unlock(&conn, &mut session, password.as_bytes())?;
    // Typing the master password starts biometric unlock's seven days again.
    crate::device_unlock::note_password_unlock(
        &conn,
        crate::device_unlock::now_secs(),
        device_unlock::boot_count(&app),
    )?;
    // A vault with an account does this after a sync, by the server's clock.
    if matches!(crate::sync::load_account(&conn), Ok(None))
        && crate::trash::purge_local(&conn, &session, crate::device_unlock::now_secs()).is_err()
    {
        crate::logging::event("trash-purge-skipped");
    }
    state.touch();
    Ok(())
}

#[tauri::command]
pub fn vault_lock(state: State<AppState>) -> Result<()> {
    state.vault().lock();
    state.ssh().disconnect_all();
    Ok(())
}

#[tauri::command]
pub fn item_list(state: State<AppState>) -> Result<Vec<ItemIndexEntry>> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::list_items(&conn, &session)
}

/// One item in full, except a login's old passwords (`old_password_dates` lists those).
#[tauri::command]
pub fn item_get(state: State<AppState>, id: String) -> Result<ItemPayload> {
    state.touch();
    vault::item_for_display(&state.db(), &state.vault(), &id)
}

#[tauri::command]
pub fn item_save(
    state: State<AppState>,
    id: Option<String>,
    payload: ItemPayload,
) -> Result<String> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::save_edited_item(&conn, &session, id, &payload)
}

#[tauri::command]
pub fn item_delete(state: State<AppState>, id: String) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::delete_item(&conn, &session, &id)
}

#[tauri::command]
pub fn item_set_favorite(state: State<AppState>, id: String, favorite: bool) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::set_favorite(&conn, &session, &id, favorite)
}

#[tauri::command]
pub fn item_set_folder(
    state: State<AppState>,
    id: String,
    folder_id: Option<String>,
) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::set_folder(&conn, &session, &id, folder_id)
}

#[tauri::command]
pub fn folder_list(state: State<AppState>) -> Result<Vec<FolderEntry>> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::list_folders(&conn, &session)
}

#[tauri::command]
pub fn folder_save(state: State<AppState>, id: Option<String>, name: String) -> Result<String> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::save_folder(&conn, &session, id, &name)
}

#[tauri::command]
pub fn folder_delete(state: State<AppState>, id: String) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::delete_folder(&conn, &session, &id)
}

#[tauri::command]
pub fn item_copy_field(
    app: tauri::AppHandle,
    state: State<AppState>,
    id: String,
    field: String,
) -> Result<()> {
    let clear_after = Duration::from_secs(state.settings().clipboard_clear_secs);
    let conn = state.db();
    let session = state.vault();
    let payload = vault::get_item(&conn, &session, &id)?;
    let value = Zeroizing::new(payload.copy_value(&field)?);
    clipboard::copy_secret(&app, &value, clear_after)?;
    state.touch();
    Ok(())
}

/// The current one-time code for a login, never its secret.
#[tauri::command]
pub fn item_totp(state: State<AppState>, id: String) -> Result<TotpCode> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    vault::item_totp(&conn, &session, &id)
}

#[tauri::command]
pub fn generator_generate(options: PasswordOptions) -> Result<String> {
    Ok(generator::generate_password(&options)?)
}

/// Copies a password the generator made. It is the one place the page hands Rust a secret
/// to copy, so it needs an unlocked vault, takes only a short value, and clears the clipboard
/// on the same timer as a copied field.
#[tauri::command]
pub fn generator_copy(app: tauri::AppHandle, state: State<AppState>, text: String) -> Result<()> {
    const MAX_LEN: usize = 256;
    let text = Zeroizing::new(text);
    if !state.vault().is_unlocked() {
        return Err(crate::error::AppError::Locked);
    }
    if text.is_empty() || text.len() > MAX_LEN {
        return Err(crate::error::AppError::InvalidInput);
    }
    let clear_after = Duration::from_secs(state.settings().clipboard_clear_secs);
    clipboard::copy_secret(&app, &text, clear_after)?;
    state.touch();
    Ok(())
}

#[tauri::command]
pub fn settings_get(state: State<AppState>) -> Result<Settings> {
    Ok(state.settings().clone())
}

#[tauri::command]
pub fn settings_set(state: State<AppState>, settings: Settings) -> Result<()> {
    let conn = state.db();
    persist_settings(&conn, &settings)?;
    *state.settings() = settings;
    Ok(())
}
