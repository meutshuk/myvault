use tauri::State;
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, Result};
use crate::state::AppState;
use crate::website;

/// Opens one of a login's saved websites in the default browser.
#[tauri::command]
pub fn item_open_website(
    app: tauri::AppHandle,
    state: State<AppState>,
    id: String,
    index: usize,
) -> Result<()> {
    state.touch();
    let address = website::address(&state.db(), &state.vault(), &id, index)?;
    app.opener()
        .open_url(address, None::<&str>)
        .map_err(|_| AppError::OpenWebsite)
}
