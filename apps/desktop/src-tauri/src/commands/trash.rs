use tauri::State;

use crate::device_unlock::now_secs;
use crate::error::Result;
use crate::state::AppState;
use crate::trash::{self, HostRef, TrashEntry};

#[tauri::command]
pub fn trash_list(state: State<AppState>) -> Result<Vec<TrashEntry>> {
    state.touch();
    trash::list(&state.db(), &state.vault(), now_secs())
}

#[tauri::command]
pub fn item_trash(state: State<AppState>, id: String) -> Result<()> {
    state.touch();
    trash::put(&state.db(), &state.vault(), &id, now_secs())
}

#[tauri::command]
pub fn item_restore(state: State<AppState>, id: String) -> Result<()> {
    state.touch();
    trash::restore(&state.db(), &state.vault(), &id)
}

/// Deletes one item of the trash for good. The UI asks first.
#[tauri::command]
pub fn item_delete_forever(state: State<AppState>, id: String) -> Result<()> {
    state.touch();
    trash::delete_forever(&state.db(), &state.vault(), &id)
}

/// Deletes the whole trash for good and returns how many items that was. The UI asks first.
#[tauri::command]
pub fn trash_empty(state: State<AppState>) -> Result<usize> {
    state.touch();
    trash::empty(&state.db(), &state.vault())
}

/// The SSH hosts that sign in with this login or key, to warn before it goes to the trash.
#[tauri::command]
pub fn item_used_by(state: State<AppState>, id: String) -> Result<Vec<HostRef>> {
    state.touch();
    trash::hosts_using(&state.db(), &state.vault(), &id)
}
