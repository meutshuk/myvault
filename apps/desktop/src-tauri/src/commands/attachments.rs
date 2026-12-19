use std::path::PathBuf;

use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tokio::sync::oneshot;

use crate::attachments::{self, AttachmentInfo, AttachmentRef};
use crate::error::{AppError, Result};
use crate::state::AppState;

/// Asks the person to pick a file. `None` means they closed the dialog. The dialog is
/// opened from here, so the webview never sees a path or any file bytes.
async fn choose_file(app: &AppHandle) -> Option<PathBuf> {
    let (sender, receiver) = oneshot::channel();
    app.dialog()
        .file()
        .set_title("Attach a file")
        .pick_file(move |picked| {
            let _ = sender.send(picked);
        });
    receiver.await.ok().flatten()?.into_path().ok()
}

/// Asks where to save a file. `None` means they closed the dialog. On Android the answer
/// is a `content://` address, not a path, so it stays a `FilePath` until `write_target`.
pub(super) async fn choose_save_target(
    app: &AppHandle,
    title: &str,
    file_name: &str,
) -> Option<FilePath> {
    let (sender, receiver) = oneshot::channel();
    app.dialog()
        .file()
        .set_title(title)
        .set_file_name(file_name)
        .save_file(move |picked| {
            let _ = sender.send(picked);
        });
    receiver.await.ok().flatten()
}

/// Writes `bytes` to what `choose_save_target` returned, replacing what was there. With
/// `owner_only` the file is made readable by its owner alone where the system has file
/// modes (Android's file dialog hands the file to the app that asked, so it has no such
/// setting to make).
pub(super) fn write_target(
    app: &AppHandle,
    target: FilePath,
    bytes: &[u8],
    owner_only: bool,
) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        use std::io::Write;
        use tauri_plugin_fs::{FsExt, OpenOptions};

        let _ = owner_only;
        let mut options = OpenOptions::new();
        options.read(false).write(true).create(true).truncate(true);
        let mut file = app.fs().open(target, options).map_err(|_| AppError::File)?;
        file.write_all(bytes).map_err(|_| AppError::File)?;
        file.flush().map_err(|_| AppError::File)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        let path = target.into_path().map_err(|_| AppError::File)?;
        if owner_only {
            super::recovery::write_private(&path, bytes)
        } else {
            std::fs::write(path, bytes).map_err(|_| AppError::File)
        }
    }
}

/// Lets the person pick a file and attaches it to the item. `None` if they cancelled.
#[tauri::command]
pub async fn attachment_add(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: String,
) -> Result<Option<AttachmentRef>> {
    state.touch();
    // Anything that would stop the attach is reported before the dialog opens.
    {
        let conn = state.db();
        let session = state.vault();
        attachments::check_can_add(&conn, &session, &item_id)?;
    }

    let Some(path) = choose_file(&app).await else {
        return Ok(None);
    };
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let bytes = tauri::async_runtime::spawn_blocking(move || attachments::read_file(&path))
        .await
        .map_err(|_| AppError::Internal)??;

    state.touch();
    let conn = state.db();
    let session = state.vault();
    attachments::add_bytes(&conn, &session, &item_id, &file_name, &bytes).map(Some)
}

/// Lets the person choose where to save an attachment and writes the decrypted file
/// there. `false` if they cancelled.
#[tauri::command]
pub async fn attachment_save_as(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: String,
    attachment_id: String,
) -> Result<bool> {
    state.touch();
    let reference = {
        let conn = state.db();
        let session = state.vault();
        attachments::find_available(&conn, &session, &item_id, &attachment_id)?
    };

    let Some(target) = choose_save_target(&app, "Save attachment", &reference.file_name).await
    else {
        return Ok(false);
    };

    // Decrypted only now, so the file is not held in memory while the dialog is open.
    let bytes = {
        let conn = state.db();
        let session = state.vault();
        attachments::open_bytes(&conn, &session, &item_id, &attachment_id)?
    };
    let writer = app.clone();
    tauri::async_runtime::spawn_blocking(move || write_target(&writer, target, &bytes, false))
        .await
        .map_err(|_| AppError::Internal)??;
    state.touch();
    Ok(true)
}

#[tauri::command]
pub fn attachment_remove(
    state: State<AppState>,
    item_id: String,
    attachment_id: String,
) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    attachments::remove(&conn, &session, &item_id, &attachment_id)
}

/// The item's files and whether each is on this device. No file contents.
#[tauri::command]
pub fn attachment_list(state: State<AppState>, item_id: String) -> Result<Vec<AttachmentInfo>> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    attachments::list(&conn, &session, &item_id)
}
