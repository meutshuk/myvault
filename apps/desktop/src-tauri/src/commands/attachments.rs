use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tokio::sync::oneshot;
use zeroize::Zeroizing;

use crate::attachments::{self, AttachmentInfo, AttachmentRef};
use crate::error::{AppError, Result};
use crate::state::AppState;

/// Asks the person to pick a file. `None` means they closed the dialog. The dialog is
/// opened from here, so the webview never sees a path or any file bytes. On Android the
/// answer is a `content://` address, so it stays a `FilePath` until `read_picked`.
async fn choose_file(app: &AppHandle) -> Option<FilePath> {
    let (sender, receiver) = oneshot::channel();
    app.dialog()
        .file()
        .set_title("Attach a file")
        .pick_file(move |picked| {
            let _ = sender.send(picked);
        });
    receiver.await.ok().flatten()
}

/// The file name inside a `content://` address, such as `…/document/primary%3ADownload%2Fa.txt`.
/// The last piece after a `/` or `:` once the `%XX` escapes are undone.
#[cfg(any(target_os = "android", test))]
fn name_from_content_uri(uri: &str) -> String {
    let without_query = uri.split(['?', '#']).next().unwrap_or(uri);
    let last = without_query.rsplit('/').next().unwrap_or(without_query);
    let mut bytes = Vec::with_capacity(last.len());
    let raw = last.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' {
            if let Some(value) = last
                .get(i + 1..i + 3)
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
            {
                bytes.push(value);
                i += 3;
                continue;
            }
        }
        bytes.push(raw[i]);
        i += 1;
    }
    let decoded = String::from_utf8_lossy(&bytes).into_owned();
    decoded
        .rsplit(['/', ':'])
        .next()
        .unwrap_or(&decoded)
        .to_string()
}

/// Reads what `choose_file` returned and its name, refusing anything over the size limit.
fn read_picked(app: &AppHandle, picked: FilePath) -> Result<(String, Zeroizing<Vec<u8>>)> {
    #[cfg(target_os = "android")]
    {
        use std::io::Read;
        use tauri_plugin_fs::{FsExt, OpenOptions};

        let name = name_from_content_uri(&picked.to_string());
        let mut options = OpenOptions::new();
        options.read(true);
        let file = app.fs().open(picked, options).map_err(|_| AppError::File)?;
        let mut bytes = Zeroizing::new(Vec::new());
        // One byte more than the limit tells a file that is too big from one that just fits.
        file.take(attachments::MAX_FILE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| AppError::File)?;
        if bytes.len() > attachments::MAX_FILE_BYTES {
            return Err(AppError::AttachmentTooLarge);
        }
        Ok((name, bytes))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        let path = picked.into_path().map_err(|_| AppError::File)?;
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        Ok((name, attachments::read_file(&path)?))
    }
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

    let Some(picked) = choose_file(&app).await else {
        return Ok(None);
    };
    let reader = app.clone();
    let (file_name, bytes) =
        tauri::async_runtime::spawn_blocking(move || read_picked(&reader, picked))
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

#[cfg(test)]
mod tests {
    use super::name_from_content_uri;

    #[test]
    fn names_a_file_from_a_document_address() {
        assert_eq!(
            name_from_content_uri(
                "content://com.android.providers.downloads.documents/document/msf%3A1234"
            ),
            "1234"
        );
        assert_eq!(
            name_from_content_uri("content://com.android.externalstorage.documents/document/primary%3ADownload%2Freport%20final.pdf"),
            "report final.pdf"
        );
    }

    #[test]
    fn ignores_a_query_and_keeps_a_plain_name() {
        assert_eq!(
            name_from_content_uri("content://x/files/key.pem?size=3"),
            "key.pem"
        );
        assert_eq!(name_from_content_uri("content://x/files/100%"), "100%");
    }
}
