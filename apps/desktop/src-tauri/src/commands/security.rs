use tauri::State;

use crate::device_unlock::now_secs;
use crate::error::Result;
use crate::leaks;
use crate::security::{self, SecurityCheck};
use crate::state::AppState;

/// Which logins have a password problem. The page asks after every change to the vault, also
/// one that a sync brought, so this does not count as the person being there. It runs off
/// the main thread: judging a large vault's passwords takes a moment.
#[tauri::command(async)]
pub fn security_check(state: State<AppState>) -> Result<SecurityCheck> {
    security::check(&state, now_secs())
}

#[tauri::command]
pub fn problem_ignore(
    state: State<AppState>,
    id: String,
    problem: String,
    ignored: bool,
) -> Result<()> {
    state.touch();
    security::set_ignored(&state.db(), &state.vault(), &id, &problem, ignored)
}

/// Brings back every warning the person ignored.
#[tauri::command]
pub fn problems_show_again(state: State<AppState>) -> Result<()> {
    state.touch();
    security::show_all(&state.db(), &state.vault())
}

/// Turns the leak check on or off. Turning it off forgets what it found.
#[tauri::command]
pub fn leak_check_set(state: State<AppState>, on: bool) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    if on {
        leaks::turn_on(&conn, &session)
    } else {
        leaks::turn_off(&conn, &session)
    }
}

/// Asks the leak service about the passwords that are due, or about all of them. Does nothing
/// while the check is off. Not counted as the person being there: the page also asks by itself.
#[tauri::command]
pub async fn leak_check_run(state: State<'_, AppState>, everything: bool) -> Result<()> {
    leaks::run(&state, leaks::SERVICE, everything, now_secs()).await
}
