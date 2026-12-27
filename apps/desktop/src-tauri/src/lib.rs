mod attachments;
mod clipboard;
mod commands;
pub use myvault_core::{card, generator, totp};
mod autofill;
mod crypto;
mod device_unlock;
mod error;
mod impex;
mod leaks;
mod lifecycle;
mod logging;
mod recovery;
mod security;
mod ssh;
mod state;
mod storage;
mod sync;
mod trash;
mod vault;
mod website;

use std::time::Duration;

use serde::Serialize;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{Emitter, Manager};

use crate::state::AppState;

#[derive(Debug, Serialize)]
struct AppInfo {
    name: String,
    version: &'static str,
}

impl AppInfo {
    fn new(name: &str) -> Self {
        Self {
            name: name.to_owned(),
            version: env!("CARGO_PKG_VERSION"),
        }
    }
}

/// The name is the build's `productName`: MyVault, MyVault Beta or MyVault Dev.
#[tauri::command]
fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo::new(&app.package_info().name)
}

#[cfg(desktop)]
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let app_menu = SubmenuBuilder::new(app, &app.package_info().name)
        .item(&PredefinedMenuItem::about(app, None, None)?)
        .separator()
        .item(
            &MenuItemBuilder::with_id("settings", "Settings...")
                .accelerator("CmdOrCtrl+,")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("lock-vault", "Lock Vault")
                .accelerator("CmdOrCtrl+L")
                .build(app)?,
        )
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;

    let file_menu = SubmenuBuilder::new(app, "File")
        .item(
            &MenuItemBuilder::with_id("new-login", "New Login")
                .accelerator("CmdOrCtrl+N")
                .build(app)?,
        )
        .item(&MenuItemBuilder::with_id("new-note", "New Note").build(app)?)
        .item(&MenuItemBuilder::with_id("new-card", "New Credit Card").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("new-ssh-key", "New SSH Key").build(app)?)
        .item(&MenuItemBuilder::with_id("new-ssh-host", "New SSH Host").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("import-export", "Import / Export...").build(app)?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "View")
        .item(
            &MenuItemBuilder::with_id("home", "Home")
                .accelerator("CmdOrCtrl+0")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("filter-all", "All Items")
                .accelerator("CmdOrCtrl+1")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("filter-login", "Logins")
                .accelerator("CmdOrCtrl+2")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("filter-note", "Secure Notes")
                .accelerator("CmdOrCtrl+3")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("filter-host", "SSH Hosts")
                .accelerator("CmdOrCtrl+4")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("filter-key", "SSH Keys")
                .accelerator("CmdOrCtrl+5")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("filter-card", "Credit Cards")
                .accelerator("CmdOrCtrl+6")
                .build(app)?,
        )
        .item(&MenuItemBuilder::with_id("security", "Security").build(app)?)
        .item(&MenuItemBuilder::with_id("trash", "Trash").build(app)?)
        .separator()
        .item(
            &MenuItemBuilder::with_id("toggle-terminal", "Show or Hide Session")
                .accelerator("CmdOrCtrl+Shift+T")
                .build(app)?,
        )
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        app_info,
        commands::vault_status,
        commands::autofill::autofill_status,
        commands::autofill::autofill_open_settings,
        commands::autofill::autofill_candidates,
        commands::autofill::autofill_fill,
        commands::autofill::autofill_remember_app,
        commands::autofill::autofill_pending,
        commands::autofill::autofill_save_confirm,
        commands::autofill::autofill_cancel,
        commands::device_unlock::device_unlock_status,
        commands::device_unlock::device_unlock_enable,
        commands::device_unlock::device_unlock_disable,
        commands::device_unlock::device_unlock_unlock,
        commands::generator_copy,
        commands::impex::vault_export_encrypted_save,
        commands::impex::vault_export_csv_save,
        commands::vault_create,
        commands::vault_unlock,
        commands::vault_lock,
        commands::item_list,
        commands::item_get,
        commands::item_save,
        commands::trash::trash_list,
        commands::trash::item_trash,
        commands::trash::item_restore,
        commands::trash::item_delete_forever,
        commands::trash::trash_empty,
        commands::trash::item_used_by,
        commands::old_passwords::old_password_dates,
        commands::old_passwords::old_password_reveal,
        commands::old_passwords::old_password_copy,
        commands::old_passwords::old_passwords_clear,
        commands::item_set_favorite,
        commands::item_set_folder,
        commands::folder_list,
        commands::folder_save,
        commands::folder_delete,
        commands::item_copy_field,
        commands::item_totp,
        commands::website::item_open_website,
        commands::security::security_check,
        commands::security::problem_ignore,
        commands::security::problems_show_again,
        commands::security::leak_check_set,
        commands::security::leak_check_run,
        commands::attachments::attachment_add,
        commands::attachments::attachment_save_as,
        commands::attachments::attachment_remove,
        commands::attachments::attachment_list,
        commands::generator_generate,
        commands::settings_get,
        commands::settings_set,
        commands::update::update_check,
        commands::update::update_install,
        commands::ssh::ssh_key_generate,
        commands::ssh::ssh_key_import,
        commands::ssh::ssh_connect,
        commands::ssh::ssh_respond_hostkey,
        commands::ssh::terminal_write,
        commands::ssh::terminal_resize,
        commands::ssh::terminal_disconnect,
        commands::sync::sync_status,
        commands::sync::account_connect,
        commands::sync::account_request_verification,
        commands::sync::account_prelogin,
        commands::sync::account_verify_otp,
        commands::sync::account_request_hint,
        commands::password::account_change_password,
        commands::recovery::recovery_status,
        commands::recovery::recovery_key_create,
        commands::recovery::recovery_kit_save,
        commands::recovery::recovery_key_activate,
        commands::recovery::recovery_key_discard,
        commands::reset_password::recovery_check,
        commands::reset_password::recovery_complete,
        commands::reset_password::recovery_cancel,
        commands::sync::account_logout,
        commands::delete_account::account_delete,
        commands::sync::sync_now,
        commands::sync::sync_devices,
        commands::sync::sync_revoke_device,
        commands::impex::vault_export_encrypted,
        commands::impex::vault_export_csv,
        commands::impex::vault_import
    ];

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Only for `item_open_website`: the webview has no permission to call it, and links
        // in the page are left alone.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        );
    // Desktop only. The feed URL and key come from tauri.conf.json; the webview is granted
    // no updater permission and goes through `update_check` / `update_install` instead.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(tauri_plugin_clipboard_manager::init())
        // Only for `write_target`: the app has no capability that lets the webview call it.
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_myvault_android::init());

    builder
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            std::fs::create_dir_all(&data_dir)?;
            let conn = storage::open(&data_dir.join("myvault.db"))?;
            app.manage(AppState::new(conn)?);

            #[cfg(desktop)]
            {
                let menu = build_menu(app.handle())?;
                app.set_menu(menu)?;
                // The beta and dev builds run beside the real app, so the window says which it is.
                if let Some(window) = app.get_webview_window("main") {
                    window.set_title(&app.package_info().name)?;
                }
                app.on_menu_event(|app, event| {
                    logging::event("menu");
                    let _ = app.emit("menu", event.id().as_ref().to_string());
                });
            }

            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(5));
                let state = handle.state::<AppState>();
                let auto_lock_secs = state.settings().auto_lock_secs;
                let unlocked = state.vault().is_unlocked();
                if unlocked && auto_lock_secs > 0 && state.idle_for().as_secs() >= auto_lock_secs {
                    lock_vault(&handle, "idle");
                }
            });

            #[cfg(target_os = "android")]
            watch_app_in_view(app.handle().clone());

            let sync_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut last: Option<std::time::Instant> = None;
                loop {
                    tokio::time::sleep(Duration::from_secs(10)).await;
                    let (interval, unlocked, configured) = {
                        let state = sync_handle.state::<AppState>();
                        let interval = state.settings().auto_sync_secs;
                        let unlocked = state.vault().is_unlocked();
                        let configured = {
                            let conn = state.db();
                            matches!(sync::load_account(&conn), Ok(Some(_)))
                        };
                        (interval, unlocked, configured)
                    };
                    if interval == 0 || !unlocked || !configured {
                        continue;
                    }
                    let due = last
                        .map(|moment| moment.elapsed().as_secs() >= interval)
                        .unwrap_or(true);
                    if !due {
                        continue;
                    }
                    let report = {
                        let state = sync_handle.state::<AppState>();
                        commands::sync::run(&state).await
                    };
                    match report {
                        Ok(report) => commands::sync::emit_sync(&sync_handle, &report),
                        Err(error) => commands::sync::emit_sync_failed(&sync_handle, &error),
                    }
                    last = Some(std::time::Instant::now());
                }
            });

            Ok(())
        })
        .invoke_handler(move |invoke| {
            logging::command(invoke.message.command());
            handler(invoke)
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Locks the vault and tells the page why (`idle`, `background` or `screen_off`).
fn lock_vault(handle: &tauri::AppHandle, reason: &str) {
    let state = handle.state::<AppState>();
    state.vault().lock();
    state.ssh().disconnect_all();
    logging::event("vault-locked");
    let _ = handle.emit("vault-locked", reason);
}

/// Phone only: locks the vault when the screen turns off or the app has been out of sight
/// longer than the setting. The plugin does the timing and keeps the screen covered on
/// return until this has locked; see `lifecycle.rs`.
#[cfg(target_os = "android")]
fn watch_app_in_view(handle: tauri::AppHandle) {
    use tauri_plugin_myvault_android::MyVaultAndroidExt;

    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let (limit_secs, unlocked) = {
            let state = handle.state::<AppState>();
            let limit = state.settings().background_lock_secs;
            let unlocked = state.vault().is_unlocked();
            (limit, unlocked)
        };
        let limit_ms = if limit_secs == 0 {
            -1
        } else {
            (limit_secs * 1000) as i64
        };
        let Ok(native) = handle.myvault_android().lifecycle_state(limit_ms, unlocked) else {
            continue;
        };
        let life = lifecycle::Lifecycle {
            must_lock: native.must_lock,
            backgrounded_ms: native.backgrounded_ms,
        };
        if unlocked {
            if let Some(reason) = lifecycle::decide(&life, limit_secs) {
                lock_vault(&handle, reason.as_str());
            }
        }
        if life.must_lock.is_some() {
            let _ = handle.myvault_android().lifecycle_locked();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_name_and_version() {
        let info = AppInfo::new("MyVault Beta");
        assert_eq!(info.name, "MyVault Beta");
        assert!(!info.version.is_empty());
    }
}
