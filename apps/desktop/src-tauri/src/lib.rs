mod clipboard;
mod commands;
mod crypto;
mod error;
mod generator;
mod ssh;
mod state;
mod storage;
mod vault;

use std::time::Duration;

use serde::Serialize;
use tauri::{Emitter, Manager};

use crate::state::AppState;

#[derive(Debug, Serialize)]
struct AppInfo {
    name: &'static str,
    version: &'static str,
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        name: "MyVault",
        version: env!("CARGO_PKG_VERSION"),
    }
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            std::fs::create_dir_all(&data_dir)?;
            let conn = storage::open(&data_dir.join("myvault.db"))?;
            app.manage(AppState::new(conn)?);

            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(5));
                let state = handle.state::<AppState>();
                let auto_lock_secs = state.settings().auto_lock_secs;
                let unlocked = state.vault().is_unlocked();
                if unlocked && auto_lock_secs > 0 && state.idle_for().as_secs() >= auto_lock_secs {
                    state.vault().lock();
                    state.ssh().disconnect_all();
                    let _ = handle.emit("vault-locked", ());
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            commands::vault_status,
            commands::vault_create,
            commands::vault_unlock,
            commands::vault_lock,
            commands::item_list,
            commands::item_get,
            commands::item_save,
            commands::item_delete,
            commands::item_copy_field,
            commands::generator_generate,
            commands::settings_get,
            commands::settings_set,
            commands::ssh::ssh_key_generate,
            commands::ssh::ssh_key_import,
            commands::ssh::ssh_connect,
            commands::ssh::ssh_respond_hostkey,
            commands::ssh::terminal_write,
            commands::ssh::terminal_resize,
            commands::ssh::terminal_disconnect
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_name_and_version() {
        let info = app_info();
        assert_eq!(info.name, "MyVault");
        assert!(!info.version.is_empty());
    }
}
