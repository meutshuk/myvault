//! The passwords a login had before. The page gets their dates; a password leaves Rust only
//! when the person asks to see or copy that one.

use std::time::Duration;

use tauri::State;
use zeroize::Zeroizing;

use crate::clipboard;
use crate::error::Result;
use crate::state::AppState;
use crate::vault;

/// When each old password was replaced, newest first, in Unix seconds. Each date also names
/// its password in the commands below.
#[tauri::command]
pub fn old_password_dates(state: State<AppState>, id: String) -> Result<Vec<u64>> {
    state.touch();
    vault::old_password_dates(&state.db(), &state.vault(), &id)
}

#[tauri::command]
pub fn old_password_reveal(state: State<AppState>, id: String, changed_at: u64) -> Result<String> {
    state.touch();
    vault::old_password(&state.db(), &state.vault(), &id, changed_at)
}

#[tauri::command]
pub fn old_password_copy(
    app: tauri::AppHandle,
    state: State<AppState>,
    id: String,
    changed_at: u64,
) -> Result<()> {
    let clear_after = Duration::from_secs(state.settings().clipboard_clear_secs);
    let password = Zeroizing::new(vault::old_password(
        &state.db(),
        &state.vault(),
        &id,
        changed_at,
    )?);
    clipboard::copy_secret(&app, &password, clear_after)?;
    state.touch();
    Ok(())
}

/// Forgets every old password of a login. The UI asks first.
#[tauri::command]
pub fn old_passwords_clear(state: State<AppState>, id: String) -> Result<()> {
    state.touch();
    vault::clear_old_passwords(&state.db(), &state.vault(), &id)
}
