//! The attachment part of a sync. The network calls are made here; what to send, fetch
//! and delete is worked out by `attachments`, which only looks at local state.
//!
//! A problem with one file never stops the items from syncing. Whatever could not be
//! sent or fetched stays as it is and is tried again on the next sync.

use crate::attachments;
use crate::error::{AppError, Result};
use crate::logging;
use crate::state::AppState;
use crate::sync::UploadOutcome;

use super::sync::Authenticated;

/// Sends every file that is waiting to go up. Returns how many could not be sent: the
/// server refused them for size, failed, or could not be reached.
pub(super) async fn upload_pending(state: &AppState, auth: &Authenticated) -> Result<usize> {
    let ids = {
        let conn = state.db();
        attachments::pending_uploads(&conn)?
    };
    if ids.is_empty() {
        return Ok(0);
    }

    // Ask what fits first, so an account that is full is not sent the same big file every
    // minute only to refuse it. The server still has the last word.
    let mut usage = match auth.client.attachment_usage(&auth.access_token).await {
        Ok(usage) => Some(usage),
        Err(AppError::AuthInvalid) => return Err(AppError::AuthInvalid),
        Err(AppError::Network) => return Ok(ids.len()),
        Err(_) => None,
    };

    let mut blocked = 0;
    for (index, id) in ids.iter().enumerate() {
        let blob = {
            let conn = state.db();
            attachments::blob_to_upload(&conn, id)?
        };
        // The file was removed since the list was made.
        let Some(blob) = blob else { continue };

        let length = blob.len() as u64;
        if usage.is_some_and(|usage| usage.used_bytes + length > usage.quota_bytes) {
            blocked += 1;
            continue;
        }
        match auth
            .client
            .upload_attachment(&auth.access_token, id, blob)
            .await
        {
            Ok(outcome @ (UploadOutcome::Stored | UploadOutcome::AlreadyThere)) => {
                let conn = state.db();
                attachments::mark_uploaded(&conn, id)?;
                if let (UploadOutcome::Stored, Some(usage)) = (outcome, usage.as_mut()) {
                    usage.used_bytes += length;
                }
            }
            Ok(UploadOutcome::Blocked) | Err(AppError::Server) => blocked += 1,
            // No point trying the rest while the server cannot be reached.
            Err(AppError::Network) => return Ok(blocked + ids.len() - index),
            Err(other) => return Err(other),
        }
    }
    Ok(blocked)
}

/// For after the items have been pulled: lets go of files nothing refers to any more,
/// fetches the files items refer to that this device lacks, and has the server delete the
/// ones that were let go. Returns how many files the items refer to that are still not on
/// this device.
pub(super) async fn download_and_clean_up(state: &AppState, auth: &Authenticated) -> Result<usize> {
    let plan = {
        let conn = state.db();
        let session = state.vault();
        attachments::plan_after_pull(&conn, &session)?
    };

    let mut missing = 0;
    let mut offline = false;
    for id in &plan.to_download {
        if offline {
            missing += 1;
            continue;
        }
        match auth
            .client
            .download_attachment(&auth.access_token, id)
            .await
        {
            Ok(Some(blob)) => {
                let conn = state.db();
                let session = state.vault();
                if !attachments::store_downloaded(&conn, &session, id, &blob)? {
                    missing += 1;
                }
            }
            // Not uploaded yet by the device that attached it, or sent back damaged.
            Ok(None) | Err(AppError::Server) => missing += 1,
            Err(AppError::Network) => {
                offline = true;
                missing += 1;
            }
            Err(other) => return Err(other),
        }
    }

    if !offline {
        for id in &plan.to_delete {
            match auth.client.delete_attachment(&auth.access_token, id).await {
                Ok(()) => {
                    let conn = state.db();
                    attachments::finish_delete(&conn, id)?;
                }
                Err(AppError::Network) => break,
                Err(AppError::Server) => {}
                Err(other) => return Err(other),
            }
        }
    }
    Ok(missing)
}

/// Lets an attachment problem pass: the files are tried again next sync and must not
/// stop the items from syncing. Only a bad sign-in is passed on.
pub(super) fn tolerate(result: Result<usize>) -> Result<usize> {
    match result {
        Err(AppError::AuthInvalid) => Err(AppError::AuthInvalid),
        Err(_) => {
            logging::event("attachment-sync-skipped");
            Ok(0)
        }
        ok => ok,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attachments::{AttachmentRef, AttachmentState};
    use crate::commands::sync::run_with;
    use crate::crypto;
    use crate::storage::{self, ATTACHMENT_PENDING_DELETE, ATTACHMENT_PENDING_UPLOAD};
    use crate::sync::fake_server::{FakeServer, TOKEN};
    use crate::sync::SyncClient;
    use crate::vault::{self, ItemMeta, ItemPayload};

    const PASSWORD: &[u8] = b"correct horse battery staple";

    /// A device with an unlocked vault. Given another device, it holds the same vault.
    fn device(same_vault_as: Option<&AppState>) -> AppState {
        let conn = storage::open_in_memory().unwrap();
        match same_vault_as {
            None => vault::create(&conn, PASSWORD).unwrap(),
            Some(other) => {
                let source = other.db();
                vault::write_vault_material(
                    &conn,
                    &vault::read_kdf_params(&source).unwrap(),
                    &vault::read_wrapped_vault_key(&source).unwrap(),
                )
                .unwrap();
            }
        }
        let state = AppState::new(conn).unwrap();
        vault::unlock(&state.db(), &mut state.vault(), PASSWORD).unwrap();
        state
    }

    fn signed_in(server: &FakeServer) -> Authenticated {
        Authenticated {
            client: SyncClient::new(&server.url).unwrap(),
            access_token: TOKEN.to_string(),
        }
    }

    fn login(name: &str) -> ItemPayload {
        ItemPayload::Login {
            schema_version: crypto::SCHEMA_VERSION,
            name: name.to_string(),
            username: "user".to_string(),
            password: "pw".to_string(),
            urls: Vec::new(),
            notes: String::new(),
            totp: String::new(),
            meta: ItemMeta::default(),
        }
    }

    fn save_login(state: &AppState, name: &str) -> String {
        vault::save_item(&state.db(), &state.vault(), None, &login(name)).unwrap()
    }

    fn add_file(state: &AppState, item: &str, name: &str, bytes: &[u8]) -> AttachmentRef {
        attachments::add_bytes(&state.db(), &state.vault(), item, name, bytes).unwrap()
    }

    fn row_state(state: &AppState, id: &str) -> Option<String> {
        storage::get_attachment(&state.db(), id)
            .unwrap()
            .map(|row| row.state)
    }

    fn contents(state: &AppState, item: &str, id: &str) -> Vec<u8> {
        attachments::open_bytes(&state.db(), &state.vault(), item, id)
            .unwrap()
            .to_vec()
    }

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack
            .windows(needle.len())
            .any(|window| window == needle)
    }

    #[tokio::test]
    async fn a_new_file_goes_up_as_ciphertext_and_is_marked_synced() {
        let server = FakeServer::start();
        let state = device(None);
        let item = save_login(&state, "GitHub");
        let file = add_file(&state, &item, "scan.pdf", b"%PDF very private bytes");

        let blocked = upload_pending(&state, &signed_in(&server)).await.unwrap();

        assert_eq!(blocked, 0);
        let on_server = server.blob(&file.id).expect("uploaded");
        assert!(!contains(&on_server, b"very private"));
        assert_eq!(
            on_server,
            storage::get_attachment(&state.db(), &file.id)
                .unwrap()
                .unwrap()
                .data,
            "the server holds exactly the local blob"
        );
        assert_eq!(
            row_state(&state, &file.id).as_deref(),
            Some(storage::ATTACHMENT_SYNCED)
        );

        // Nothing left to send, so the next sync makes no upload call at all.
        let before = server.requests().len();
        upload_pending(&state, &signed_in(&server)).await.unwrap();
        assert_eq!(server.requests().len(), before);
    }

    #[tokio::test]
    async fn a_full_account_is_not_sent_the_file_until_there_is_room() {
        let server = FakeServer::start();
        server.set_limits(10_000, 100);
        let state = device(None);
        let item = save_login(&state, "GitHub");
        let file = add_file(&state, &item, "big.bin", &[1u8; 500]);
        let auth = signed_in(&server);

        assert_eq!(upload_pending(&state, &auth).await.unwrap(), 1);
        assert!(
            server.requests_for("PUT").is_empty(),
            "the file was not sent"
        );
        assert_eq!(
            row_state(&state, &file.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );

        server.set_limits(10_000, 10_000);
        assert_eq!(upload_pending(&state, &auth).await.unwrap(), 0);
        assert!(server.blob(&file.id).is_some());
    }

    #[tokio::test]
    async fn a_file_over_the_servers_own_limit_is_counted_and_the_others_still_go() {
        let server = FakeServer::start();
        server.set_limits(100, 1_000_000);
        let state = device(None);
        let item = save_login(&state, "GitHub");
        let big = add_file(&state, &item, "big.bin", &[1u8; 500]);
        let small = add_file(&state, &item, "small.bin", &[2u8; 50]);

        let blocked = upload_pending(&state, &signed_in(&server)).await.unwrap();

        assert_eq!(blocked, 1);
        assert!(server.blob(&big.id).is_none());
        assert!(server.blob(&small.id).is_some());
        assert_eq!(
            row_state(&state, &big.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
    }

    #[tokio::test]
    async fn one_file_the_server_fails_on_does_not_stop_the_rest() {
        let server = FakeServer::start();
        let state = device(None);
        let item = save_login(&state, "GitHub");
        let first = add_file(&state, &item, "a.bin", &[1u8; 50]);
        let second = add_file(&state, &item, "b.bin", &[2u8; 50]);
        server.break_id(&first.id);

        let blocked = upload_pending(&state, &signed_in(&server)).await.unwrap();

        assert_eq!(blocked, 1);
        assert!(server.blob(&second.id).is_some());
        assert_eq!(
            row_state(&state, &first.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
    }

    #[tokio::test]
    async fn an_unreachable_server_leaves_every_file_for_next_time() {
        let port = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            listener.local_addr().unwrap().port()
        };
        let auth = Authenticated {
            client: SyncClient::new(&format!("http://127.0.0.1:{port}")).unwrap(),
            access_token: TOKEN.to_string(),
        };
        let state = device(None);
        let item = save_login(&state, "GitHub");
        let first = add_file(&state, &item, "a.bin", &[1u8; 50]);
        let second = add_file(&state, &item, "b.bin", &[2u8; 50]);

        assert_eq!(upload_pending(&state, &auth).await.unwrap(), 2);
        for file in [first, second] {
            assert_eq!(
                row_state(&state, &file.id).as_deref(),
                Some(ATTACHMENT_PENDING_UPLOAD)
            );
        }
        assert_eq!(download_and_clean_up(&state, &auth).await.unwrap(), 0);
    }

    #[tokio::test]
    async fn a_bad_token_stops_the_attachment_sync_with_a_sign_in_error() {
        let server = FakeServer::start();
        let a = device(None);
        let item = save_login(&a, "GitHub");
        add_file(&a, &item, "a.bin", &[1u8; 50]);
        let expired = Authenticated {
            client: SyncClient::new(&server.url).unwrap(),
            access_token: "expired".to_string(),
        };

        // Sending: the first call to the server says the token is no good.
        assert!(matches!(
            tolerate(upload_pending(&a, &expired).await),
            Err(AppError::AuthInvalid)
        ));

        // Fetching: a device whose item refers to a file it does not have.
        let b = device(Some(&a));
        storage::upsert_item(
            &b.db(),
            &storage::get_item(&a.db(), &item).unwrap().unwrap(),
        )
        .unwrap();
        assert!(matches!(
            tolerate(download_and_clean_up(&b, &expired).await),
            Err(AppError::AuthInvalid)
        ));
    }

    #[test]
    fn other_attachment_problems_are_tolerated() {
        assert_eq!(tolerate(Ok(3)).unwrap(), 3);
        assert_eq!(
            tolerate(Err(AppError::Database(rusqlite::Error::InvalidQuery))).unwrap(),
            0
        );
        assert_eq!(tolerate(Err(AppError::Locked)).unwrap(), 0);
        assert_eq!(tolerate(Err(AppError::Decryption)).unwrap(), 0);
        assert!(matches!(
            tolerate(Err(AppError::AuthInvalid)),
            Err(AppError::AuthInvalid)
        ));
    }

    #[tokio::test]
    async fn a_file_the_server_does_not_have_yet_is_counted_then_fetched_later() {
        let server = FakeServer::start();
        let a = device(None);
        let b = device(Some(&a));
        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "scan.pdf", b"contents");
        // B has the item but the file has not been uploaded yet.
        let record = storage::get_item(&a.db(), &item).unwrap().unwrap();
        storage::upsert_item(&b.db(), &record).unwrap();
        let auth = signed_in(&server);

        assert_eq!(download_and_clean_up(&b, &auth).await.unwrap(), 1);
        assert!(storage::get_attachment(&b.db(), &file.id)
            .unwrap()
            .is_none());
        let listed = attachments::list(&b.db(), &b.vault(), &item).unwrap();
        assert_eq!(listed[0].state, AttachmentState::Missing);

        upload_pending(&a, &auth).await.unwrap();
        assert_eq!(download_and_clean_up(&b, &auth).await.unwrap(), 0);
        assert_eq!(contents(&b, &item, &file.id), b"contents");
    }

    #[tokio::test]
    async fn a_downloaded_blob_that_does_not_open_is_not_kept() {
        let server = FakeServer::start();
        let a = device(None);
        let item = save_login(&a, "GitHub");
        let genuine = add_file(&a, &item, "genuine.pdf", b"genuine");
        let garbage = add_file(&a, &item, "garbage.pdf", b"garbage");
        let swapped = add_file(&a, &item, "swapped.pdf", b"swapped");

        // What the server hands back: the right blob, noise, and a real blob that was
        // sealed for a different file.
        let sealed = |id: &str| storage::get_attachment(&a.db(), id).unwrap().unwrap().data;
        server.seed(&genuine.id, sealed(&genuine.id));
        server.seed(&garbage.id, vec![7u8; 100]);
        server.seed(&swapped.id, sealed(&genuine.id));

        let b = device(Some(&a));
        storage::upsert_item(
            &b.db(),
            &storage::get_item(&a.db(), &item).unwrap().unwrap(),
        )
        .unwrap();
        let missing = download_and_clean_up(&b, &signed_in(&server))
            .await
            .unwrap();

        assert_eq!(missing, 2);
        assert_eq!(contents(&b, &item, &genuine.id), b"genuine");
        assert!(storage::get_attachment(&b.db(), &garbage.id)
            .unwrap()
            .is_none());
        assert!(storage::get_attachment(&b.db(), &swapped.id)
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn a_released_file_that_an_item_refers_to_again_is_fetched_not_deleted() {
        let server = FakeServer::start();
        let a = device(None);
        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "scan.pdf", b"contents");
        let auth = signed_in(&server);
        upload_pending(&a, &auth).await.unwrap();

        // This device let go of the file, then a pulled item brought the reference back.
        storage::release_attachment(&a.db(), &file.id).unwrap();
        assert_eq!(
            row_state(&a, &file.id).as_deref(),
            Some(ATTACHMENT_PENDING_DELETE)
        );

        assert_eq!(download_and_clean_up(&a, &auth).await.unwrap(), 0);
        assert!(
            server.blob(&file.id).is_some(),
            "not deleted from the server"
        );
        assert!(server.requests_for("DELETE").is_empty());
        assert_eq!(contents(&a, &item, &file.id), b"contents");
    }

    #[tokio::test]
    async fn a_file_attached_on_one_device_reaches_another_and_removing_it_clears_both() {
        let server = FakeServer::start();
        let a = device(None);
        let b = device(Some(&a));
        let auth = signed_in(&server);

        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "scan.pdf", b"%PDF-1.7 the contents");
        let report = run_with(&a, &auth).await.unwrap();
        assert_eq!(
            (
                report.pushed,
                report.attachments_blocked,
                report.attachments_missing
            ),
            (1, 0, 0)
        );
        assert_eq!(server.ids(), vec![file.id.clone()]);

        let report = run_with(&b, &auth).await.unwrap();
        assert_eq!((report.pulled, report.attachments_missing), (1, 0));
        assert_eq!(contents(&b, &item, &file.id), b"%PDF-1.7 the contents");
        assert_eq!(
            attachments::list(&b.db(), &b.vault(), &item).unwrap()[0].state,
            AttachmentState::Synced
        );

        // The file goes up before the item that refers to it, so another device that
        // pulls the item never finds a reference with nothing behind it.
        let calls: Vec<String> = server
            .requests()
            .iter()
            .filter(|request| request.method != "GET" || request.path.contains("attachments/"))
            .map(|request| {
                format!(
                    "{} {}",
                    request.method,
                    request.path.split('?').next().unwrap()
                )
            })
            .collect();
        let upload = calls
            .iter()
            .position(|call| call.starts_with("PUT /api/v1/attachments/"))
            .unwrap();
        let push = calls
            .iter()
            .position(|call| call.starts_with("PUT /api/v1/items/"))
            .unwrap();
        assert!(upload < push, "{calls:?}");

        attachments::remove(&a.db(), &a.vault(), &item, &file.id).unwrap();
        run_with(&a, &auth).await.unwrap();
        assert!(server.ids().is_empty(), "the server no longer holds it");
        assert!(storage::get_attachment(&a.db(), &file.id)
            .unwrap()
            .is_none());

        run_with(&b, &auth).await.unwrap();
        assert!(storage::get_attachment(&b.db(), &file.id)
            .unwrap()
            .is_none());
        assert!(attachments::list(&b.db(), &b.vault(), &item)
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn deleting_an_item_on_one_device_clears_its_files_on_the_other() {
        let server = FakeServer::start();
        let a = device(None);
        let b = device(Some(&a));
        let auth = signed_in(&server);
        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "scan.pdf", b"contents");
        run_with(&a, &auth).await.unwrap();
        run_with(&b, &auth).await.unwrap();
        assert!(storage::get_attachment(&b.db(), &file.id)
            .unwrap()
            .is_some());

        vault::delete_item(&a.db(), &a.vault(), &item).unwrap();
        run_with(&a, &auth).await.unwrap();
        assert!(server.ids().is_empty());

        run_with(&b, &auth).await.unwrap();
        assert!(storage::get_attachment(&b.db(), &file.id)
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn a_conflict_copy_keeps_its_files_even_after_another_device_deleted_them() {
        let server = FakeServer::start();
        let a = device(None);
        let b = device(Some(&a));
        let auth = signed_in(&server);

        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "scan.pdf", b"precious contents");
        run_with(&a, &auth).await.unwrap();
        run_with(&b, &auth).await.unwrap();

        // A removes the file and syncs: the server drops the file.
        attachments::remove(&a.db(), &a.vault(), &item, &file.id).unwrap();
        run_with(&a, &auth).await.unwrap();
        assert!(server.ids().is_empty());

        // B, which had not seen that, edits the same item.
        let mut edited = vault::get_item(&b.db(), &b.vault(), &item).unwrap();
        if let ItemPayload::Login { name, .. } = &mut edited {
            *name = "GitHub (edited on B)".to_string();
        }
        vault::save_item(&b.db(), &b.vault(), Some(item.clone()), &edited).unwrap();

        let report = run_with(&b, &auth).await.unwrap();
        assert_eq!(report.conflicts, 1);
        // The copy holds the file, which the server no longer has, so it goes up again.
        assert_eq!(
            row_state(&b, &file.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
        run_with(&b, &auth).await.unwrap();
        assert!(server.blob(&file.id).is_some(), "sent again");

        // A pulls the copy and can open the file.
        run_with(&a, &auth).await.unwrap();
        let copy = vault::list_items(&a.db(), &a.vault())
            .unwrap()
            .into_iter()
            .find(|entry| entry.name.contains("conflict copy"))
            .expect("A received the conflict copy");
        assert_eq!(contents(&a, &copy.id, &file.id), b"precious contents");
    }

    #[tokio::test]
    async fn a_conflict_that_finds_the_file_still_on_the_server_just_marks_it_synced() {
        let server = FakeServer::start();
        let a = device(None);
        let b = device(Some(&a));
        let auth = signed_in(&server);
        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "scan.pdf", b"contents");
        run_with(&a, &auth).await.unwrap();
        run_with(&b, &auth).await.unwrap();

        // Both edit the name. Nobody touches the file.
        for (device, name) in [(&a, "from A"), (&b, "from B")] {
            let mut edited = vault::get_item(&device.db(), &device.vault(), &item).unwrap();
            if let ItemPayload::Login { name: field, .. } = &mut edited {
                *field = name.to_string();
            }
            vault::save_item(&device.db(), &device.vault(), Some(item.clone()), &edited).unwrap();
        }
        run_with(&a, &auth).await.unwrap();
        let report = run_with(&b, &auth).await.unwrap();
        assert_eq!(report.conflicts, 1);

        run_with(&b, &auth).await.unwrap();
        assert_eq!(
            row_state(&b, &file.id).as_deref(),
            Some(storage::ATTACHMENT_SYNCED)
        );
        assert_eq!(
            server.ids(),
            vec![file.id.clone()],
            "still one copy on the server"
        );
        assert!(
            server
                .requests_for("DELETE")
                .iter()
                .all(|request| !request.path.ends_with(&file.id)),
            "the shared file was never deleted"
        );
    }

    #[tokio::test]
    async fn items_sync_even_when_a_file_cannot_be_uploaded() {
        let server = FakeServer::start();
        server.set_limits(10, 10);
        let a = device(None);
        let auth = signed_in(&server);
        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "big.bin", &[1u8; 200]);

        let report = run_with(&a, &auth).await.unwrap();

        assert_eq!(report.pushed, 1, "the item still synced");
        assert_eq!(report.attachments_blocked, 1);
        assert!(server.item_version(&item).is_some());
        assert_eq!(
            row_state(&a, &file.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
    }

    #[tokio::test]
    async fn the_report_counts_a_file_another_device_has_not_uploaded() {
        let server = FakeServer::start();
        let a = device(None);
        let b = device(Some(&a));
        let auth = signed_in(&server);
        let item = save_login(&a, "GitHub");
        let file = add_file(&a, &item, "scan.pdf", b"contents");
        // A pushes the item but its upload is refused (no room), so B cannot get the file.
        server.set_limits(10, 10);
        run_with(&a, &auth).await.unwrap();

        let report = run_with(&b, &auth).await.unwrap();
        assert_eq!(report.attachments_missing, 1);
        assert!(storage::get_attachment(&b.db(), &file.id)
            .unwrap()
            .is_none());

        server.set_limits(1_000_000, 1_000_000);
        run_with(&a, &auth).await.unwrap();
        let report = run_with(&b, &auth).await.unwrap();
        assert_eq!(report.attachments_missing, 0);
        assert_eq!(contents(&b, &item, &file.id), b"contents");
    }

    #[test]
    fn files_waiting_to_upload_are_counted() {
        let a = device(None);
        let item = save_login(&a, "GitHub");
        assert_eq!(attachments::pending_upload_count(&a.db()).unwrap(), 0);
        add_file(&a, &item, "a.bin", &[1u8; 10]);
        add_file(&a, &item, "b.bin", &[2u8; 10]);
        assert_eq!(attachments::pending_upload_count(&a.db()).unwrap(), 2);
    }
}
