use base64::Engine;
use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use zeroize::Zeroizing;

use crate::attachments;
use crate::crypto;
use crate::error::{AppError, Result};
use crate::state::AppState;
use crate::storage::{self, ItemRecord};
use crate::sync::{
    self, ConnectAction, LocalSummary, LoginBody, PullAction, PushRequest, RegisterBody,
    RemoteItem, SyncClient,
};
use crate::trash;
use crate::vault::{self, ItemPayload, VaultSession};

use super::sync_attachments::{self, tolerate};

const B64: base64::engine::general_purpose::GeneralPurpose =
    base64::engine::general_purpose::STANDARD;

pub(super) fn b64decode(value: &str) -> Result<Vec<u8>> {
    B64.decode(value).map_err(|_| AppError::Server)
}

pub(super) fn b64encode(value: &[u8]) -> String {
    B64.encode(value)
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncStatus {
    pub configured: bool,
    pub server_url: Option<String>,
    pub email: Option<String>,
    pub device_id: Option<String>,
    /// Local changes not yet pushed to the server. Signing out discards them.
    pub pending_changes: usize,
    /// Files saved here that the server does not have yet. Signing out discards them too.
    pub pending_uploads: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncReport {
    pub pushed: usize,
    pub pulled: usize,
    pub conflicts: usize,
    /// Files that could not be uploaded this time (too big, account full, or the server
    /// could not be reached). They stay here and are tried again.
    pub attachments_blocked: usize,
    /// Files that items refer to but this device does not have yet.
    pub attachments_missing: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConnectOutcome {
    pub status: SyncStatus,
    pub created: bool,
    pub verification_required: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct PreloginOutcome {
    pub exists: bool,
}

fn unconfigured_status(pending_changes: usize, pending_uploads: usize) -> SyncStatus {
    SyncStatus {
        configured: false,
        server_url: None,
        email: None,
        device_id: None,
        pending_changes,
        pending_uploads,
    }
}

fn status_from(
    account: &sync::AccountMeta,
    pending_changes: usize,
    pending_uploads: usize,
) -> SyncStatus {
    SyncStatus {
        configured: true,
        server_url: Some(account.server_url.clone()),
        email: Some(account.email.clone()),
        device_id: Some(account.device_id.clone()),
        pending_changes,
        pending_uploads,
    }
}

#[tauri::command]
pub fn sync_status(state: State<AppState>) -> Result<SyncStatus> {
    let conn = state.db();
    let pending = storage::count_dirty_items(&conn)?;
    let uploads = attachments::pending_upload_count(&conn)?;
    match sync::load_account(&conn)? {
        Some(account) => Ok(status_from(&account, pending, uploads)),
        None => Ok(unconfigured_status(pending, uploads)),
    }
}

#[tauri::command]
pub async fn account_connect(
    state: State<'_, AppState>,
    app: AppHandle,
    email: String,
    password: String,
    verification_token: Option<String>,
    password_hint: Option<String>,
) -> Result<ConnectOutcome> {
    state.touch();
    let server_url = sync::server_url().to_string();
    let client = SyncClient::new(&server_url)?;
    let password = Zeroizing::new(password);

    let prelogin = client.prelogin(&email).await?;
    let outcome = match sync::plan_connect(prelogin.kdf_params.as_ref()) {
        ConnectAction::Login => {
            let status = login_account(
                state.inner(),
                &client,
                &server_url,
                &email,
                password.as_bytes(),
                prelogin.kdf_params,
            )
            .await?;
            ConnectOutcome {
                status,
                created: false,
                verification_required: false,
            }
        }
        ConnectAction::Register => {
            match register_account(
                state.inner(),
                &client,
                &server_url,
                &email,
                password.as_bytes(),
                verification_token.as_deref(),
                password_hint.as_deref(),
            )
            .await
            {
                Ok(status) => ConnectOutcome {
                    status,
                    created: true,
                    verification_required: false,
                },
                Err(AppError::EmailTaken) => {
                    let status = login_account(
                        state.inner(),
                        &client,
                        &server_url,
                        &email,
                        password.as_bytes(),
                        None,
                    )
                    .await?;
                    ConnectOutcome {
                        status,
                        created: false,
                        verification_required: false,
                    }
                }
                Err(AppError::VerificationRequired) => ConnectOutcome {
                    status: unconfigured_status(0, 0),
                    created: false,
                    verification_required: true,
                },
                Err(err) => return Err(err),
            }
        }
    };

    if outcome.status.configured {
        if let Ok(report) = run(state.inner()).await {
            emit_sync(&app, &report);
        }
    }
    Ok(outcome)
}

#[tauri::command]
pub async fn account_request_verification(state: State<'_, AppState>, email: String) -> Result<()> {
    state.touch();
    let client = SyncClient::new(sync::server_url())?;
    client.register_start(&email).await
}

#[tauri::command]
pub async fn account_prelogin(
    state: State<'_, AppState>,
    email: String,
) -> Result<PreloginOutcome> {
    state.touch();
    let client = SyncClient::new(sync::server_url())?;
    let prelogin = client.prelogin(&email).await?;
    Ok(PreloginOutcome {
        exists: prelogin.kdf_params.is_some(),
    })
}

#[tauri::command]
pub async fn account_verify_otp(
    state: State<'_, AppState>,
    email: String,
    token: String,
) -> Result<()> {
    state.touch();
    let client = SyncClient::new(sync::server_url())?;
    client.verify_otp(&email, &token).await
}

#[tauri::command]
pub async fn account_request_hint(state: State<'_, AppState>, email: String) -> Result<()> {
    state.touch();
    let client = SyncClient::new(sync::server_url())?;
    client.request_hint(&email).await
}

async fn register_account(
    state: &AppState,
    client: &SyncClient,
    server_url: &str,
    email: &str,
    password: &[u8],
    token: Option<&str>,
    hint: Option<&str>,
) -> Result<SyncStatus> {
    let (params, wrapped, vault_key) = {
        let conn = state.db();
        if !vault::exists(&conn)? {
            vault::create(&conn, password)?;
        }
        let mut session = state.vault();
        vault::unlock(&conn, &mut session, password)?;
        (
            vault::read_kdf_params(&conn)?,
            vault::read_wrapped_vault_key(&conn)?,
            Zeroizing::new(**session.vault_key()?),
        )
    };

    let master_key = crypto::derive_master_key(password, &params)?;
    let auth_key = crypto::derive_auth_key(&master_key)?;

    let body = RegisterBody {
        email: email.to_string(),
        auth_key: sync::encode_auth_key(&auth_key),
        kdf_params: serde_json::to_value(&params)?,
        wrapped_vault_key: b64encode(&wrapped.ciphertext),
        wrapped_nonce: b64encode(&wrapped.nonce),
        device_name: sync::detect_device_name(),
        token: token.map(str::to_string),
        hint: hint.map(str::to_string),
    };
    let auth = client.register(&body).await?;

    {
        let conn = state.db();
        sync::store_account(
            &conn,
            &vault_key,
            server_url,
            email,
            &auth.device_id,
            &auth.refresh_token,
        )?;
    }

    Ok(SyncStatus {
        configured: true,
        server_url: Some(server_url.to_string()),
        email: Some(email.to_string()),
        device_id: Some(auth.device_id),
        pending_changes: 0,
        pending_uploads: 0,
    })
}

pub(super) async fn login_account(
    state: &AppState,
    client: &SyncClient,
    server_url: &str,
    email: &str,
    password: &[u8],
    kdf_params: Option<serde_json::Value>,
) -> Result<SyncStatus> {
    let params_value = match kdf_params {
        Some(value) => value,
        None => client
            .prelogin(email)
            .await?
            .kdf_params
            .ok_or(AppError::InvalidInput)?,
    };
    let params: crypto::KdfParams =
        serde_json::from_value(params_value).map_err(|_| AppError::Server)?;

    let master_key = crypto::derive_master_key(password, &params)?;
    let auth_key = crypto::derive_auth_key(&master_key)?;
    let auth = client
        .login(&LoginBody {
            email: email.to_string(),
            auth_key: sync::encode_auth_key(&auth_key),
            device_name: sync::detect_device_name(),
        })
        .await?;

    let wrapped_vault_key = auth.wrapped_vault_key.clone().ok_or(AppError::Server)?;
    let wrapped_nonce = auth.wrapped_nonce.clone().ok_or(AppError::Server)?;
    let wrapped = crypto::Envelope {
        nonce: b64decode(&wrapped_nonce)?,
        ciphertext: b64decode(&wrapped_vault_key)?,
    };
    let remote_vault_key = crypto::unwrap_vault_key(&master_key, &wrapped, params.version)?;

    {
        let conn = state.db();
        let mut session = state.vault();
        guard_local_vault(&conn, &remote_vault_key)?;
        vault::write_vault_material(&conn, &params, &wrapped)?;
        vault::unlock(&conn, &mut session, password)?;
        let vault_key = Zeroizing::new(**session.vault_key()?);
        sync::store_account(
            &conn,
            &vault_key,
            server_url,
            email,
            &auth.device_id,
            &auth.refresh_token,
        )?;
    }

    Ok(SyncStatus {
        configured: true,
        server_url: Some(server_url.to_string()),
        email: Some(email.to_string()),
        device_id: Some(auth.device_id),
        pending_changes: 0,
        pending_uploads: 0,
    })
}

/// Refuses to replace a local vault that holds items the account's vault cannot open, which
/// would strand them.
///
/// Whether it is the same vault is decided by the Vault Key, not by the password: the
/// account's password may have been changed on another device since this one last unlocked,
/// so the local wrap can still be under the old one. If the account's Vault Key opens any
/// local item, the vault is the same and the local wrap can safely be replaced.
pub(super) fn guard_local_vault(conn: &Connection, remote_vault_key: &crypto::Key) -> Result<()> {
    if !vault::exists(conn)? {
        return Ok(());
    }
    let records = storage::list_items(conn, false)?;
    if records.is_empty() {
        return Ok(());
    }
    let same_vault = records
        .iter()
        .any(|record| vault::decrypt_plaintext(remote_vault_key, record).is_ok());
    if same_vault {
        Ok(())
    } else {
        Err(AppError::VaultMismatch)
    }
}

#[tauri::command]
pub async fn account_logout(state: State<'_, AppState>, app: AppHandle) -> Result<()> {
    state.touch();
    let email_to_remember = {
        let conn = state.db();
        sync::load_account(&conn)?.map(|a| a.email)
    };

    if let Ok(auth) = authenticated(&state).await {
        let _ = auth.client.logout(&auth.access_token).await;
    }

    wipe_device(state.inner(), email_to_remember.as_deref())?;

    let _ = app.emit("vault-logged-out", &email_to_remember);
    let _ = app.emit("vault-locked", ());
    Ok(())
}

/// Locks, ends SSH sessions and removes this device's copy of the vault and its account.
/// `remember` is the email the sign-in screen offers next time; `None` leaves the last one.
pub(super) fn wipe_device(state: &AppState, remember: Option<&str>) -> Result<()> {
    state.vault().lock();
    state.ssh().disconnect_all();
    state.sync().access_token = None;

    let conn = state.db();
    storage::reset(&conn)?;
    sync::clear_account(&conn)?;
    if let Some(email) = remember {
        let _ = storage::set_meta(&conn, "last_email", email);
    }
    Ok(())
}

#[tauri::command]
pub async fn sync_now(state: State<'_, AppState>, app: AppHandle) -> Result<SyncReport> {
    state.touch();
    let report = run(&state).await?;
    emit_sync(&app, &report);
    Ok(report)
}

pub(crate) async fn run(state: &AppState) -> Result<SyncReport> {
    let auth = authenticated(state).await?;
    run_with(state, &auth).await
}

/// One sync, for an already signed-in client. Files go up before the items that refer to
/// them are pushed, so another device never sees a reference to a file that is not there;
/// they come down, and the ones nothing refers to are cleared, after the items are pulled.
pub(super) async fn run_with(state: &AppState, auth: &Authenticated) -> Result<SyncReport> {
    let mut report = SyncReport {
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        attachments_blocked: 0,
        attachments_missing: 0,
    };
    report.attachments_blocked = tolerate(sync_attachments::upload_pending(state, auth).await)?;

    let dirty = {
        let conn = state.db();
        storage::list_dirty_items(&conn)?
    };
    for record in dirty {
        let request = PushRequest {
            item_type: record.item_type.clone(),
            ciphertext: b64encode(&record.ciphertext),
            nonce: b64encode(&record.nonce),
            base_version: record.synced_version,
            deleted: record.deleted,
        };
        match auth
            .client
            .push(&auth.access_token, &record.id, &request)
            .await?
        {
            Ok(remote) => {
                let conn = state.db();
                storage::mark_synced(&conn, &record, remote.version, &remote.updated_at)?;
                report.pushed += 1;
            }
            Err(remote) => {
                if settle_conflict(state, &remote)? {
                    report.conflicts += 1;
                }
            }
        }
    }

    let cursor = {
        let conn = state.db();
        sync::load_cursor(&conn)?
    };
    let response = auth
        .client
        .pull(&auth.access_token, cursor.as_deref())
        .await?;
    for remote in &response.items {
        let local = {
            let conn = state.db();
            storage::get_item(&conn, &remote.id)?
        };
        let summary = local.as_ref().map(|record| LocalSummary {
            version: record.synced_version,
            dirty: record.dirty,
        });
        match sync::plan_pull(summary, remote) {
            PullAction::Skip => {}
            PullAction::ApplyRemote => {
                let conn = state.db();
                store_remote(&conn, remote)?;
                report.pulled += 1;
            }
            PullAction::KeepLocalConflict => {
                if settle_conflict(state, remote)? {
                    report.conflicts += 1;
                }
            }
        }
    }
    {
        let conn = state.db();
        sync::store_cursor(&conn, &response.cursor)?;
        // After the pull, so an item another device just restored is not removed.
        if let Some(server_now) = sync::token_time(&auth.access_token) {
            if trash::purge(&conn, &state.vault(), server_now).is_err() {
                crate::logging::event("trash-purge-skipped");
            }
        }
    }
    report.attachments_missing =
        tolerate(sync_attachments::download_and_clean_up(state, auth).await)?;
    Ok(report)
}

/// Settles an item that changed both here and on the server. The server's version always
/// wins; a local edit is first saved as a copy, so nothing the person typed is lost. An item
/// deleted or moved to the trash here has nothing to save, so that just gives way
/// (`resolveConflict` in the browser extension does the same). Returns whether a copy was made.
///
/// It must not fail over what the item holds: the item would stay queued, and the same
/// error would end every later sync before anything else could be sent or received.
fn settle_conflict(state: &AppState, remote: &RemoteItem) -> Result<bool> {
    let conn = state.db();
    let session = state.vault();
    let transaction = conn.unchecked_transaction()?;
    // Read again: the person may have edited it while the server was answering.
    let edit = storage::get_item(&conn, &remote.id)?.filter(|record| !record.deleted);
    let copied = match edit.map_or(Ok(None), |record| copy_edit(&conn, &session, &record)) {
        Ok(Some(copy)) => {
            attachments::mark_for_reupload(&conn, &copy)?;
            true
        }
        Ok(None) => false,
        // Damaged on this device: there is nothing left to save.
        Err(AppError::Decryption) => {
            crate::logging::event("conflict-unreadable");
            false
        }
        // Readable, but written by a newer version of the app. It stays queued as it is
        // until that version runs here again.
        Err(AppError::InvalidInput | AppError::Serde(_)) => {
            crate::logging::event("conflict-skipped");
            return Ok(false);
        }
        Err(other) => return Err(other),
    };
    store_remote(&conn, remote)?;
    transaction.commit()?;
    Ok(copied)
}

fn copy_edit(
    conn: &Connection,
    session: &VaultSession,
    record: &ItemRecord,
) -> Result<Option<ItemPayload>> {
    if trash::holds(session, record)? {
        return Ok(None);
    }
    vault::save_copy(conn, session, record, " (conflict copy)").map(Some)
}

pub(crate) fn emit_sync(app: &AppHandle, report: &SyncReport) {
    let _ = app.emit("sync-completed", report.clone());
}

/// Tells the UI that a background sync failed. The message is the error's
/// display text, which never contains secrets.
pub(crate) fn emit_sync_failed(app: &AppHandle, error: &AppError) {
    let _ = app.emit("sync-failed", error.to_string());
}

#[tauri::command]
pub async fn sync_devices(state: State<'_, AppState>) -> Result<Vec<sync::DeviceInfo>> {
    state.touch();
    let auth = authenticated(&state).await?;
    auth.client.devices(&auth.access_token).await
}

#[tauri::command]
pub async fn sync_revoke_device(state: State<'_, AppState>, device_id: String) -> Result<()> {
    state.touch();
    let auth = authenticated(&state).await?;
    auth.client
        .revoke_device(&auth.access_token, &device_id)
        .await
}

pub(super) struct Authenticated {
    pub(super) client: SyncClient,
    pub(super) access_token: String,
}

pub(super) async fn authenticated(state: &AppState) -> Result<Authenticated> {
    let (account, refresh_token) = {
        let conn = state.db();
        let session = state.vault();
        let account = sync::load_account(&conn)?.ok_or(AppError::InvalidInput)?;
        let refresh_token =
            sync::load_refresh_token(&conn, session.vault_key()?)?.ok_or(AppError::InvalidInput)?;
        (account, refresh_token)
    };

    let client = SyncClient::new(&account.server_url)?;
    let auth = client.refresh(&refresh_token).await?;
    {
        let conn = state.db();
        let session = state.vault();
        sync::store_account(
            &conn,
            session.vault_key()?,
            &account.server_url,
            &account.email,
            &auth.device_id,
            &auth.refresh_token,
        )?;
    }
    Ok(Authenticated {
        client,
        access_token: auth.access_token,
    })
}

fn store_remote(conn: &Connection, remote: &RemoteItem) -> Result<()> {
    let created_at = storage::get_item(conn, &remote.id)?
        .map(|record| record.created_at)
        .unwrap_or_else(|| remote.updated_at.clone());
    let record = ItemRecord {
        id: remote.id.clone(),
        item_type: remote.item_type.clone(),
        ciphertext: b64decode(&remote.ciphertext)?,
        nonce: b64decode(&remote.nonce)?,
        version: remote.version,
        deleted: remote.deleted,
        dirty: false,
        synced_version: remote.version,
        created_at,
        updated_at: remote.updated_at.clone(),
    };
    storage::upsert_item(conn, &record)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::test_support::{login_item, new_device, save, second_device};
    use crate::sync::fake_server::{token_at, FakeServer, SERVER_TIME, TOKEN};

    fn signed_in(server: &FakeServer) -> Authenticated {
        Authenticated {
            client: SyncClient::new(&server.url).unwrap(),
            access_token: TOKEN.to_string(),
        }
    }

    fn names(state: &AppState) -> Vec<String> {
        let mut names: Vec<String> = vault::list_items(&state.db(), &state.vault())
            .unwrap()
            .into_iter()
            .map(|entry| entry.name)
            .collect();
        names.sort();
        names
    }

    fn rename(state: &AppState, id: &str, name: &str) {
        let payload = login_item(name);
        vault::save_item(&state.db(), &state.vault(), Some(id.to_string()), &payload).unwrap();
    }

    fn trash_item(state: &AppState, id: &str) {
        trash::put(&state.db(), &state.vault(), id, 1_800_000_000).unwrap();
    }

    fn trashed(state: &AppState) -> Vec<String> {
        trash::list(&state.db(), &state.vault(), 0)
            .unwrap()
            .into_iter()
            .map(|entry| entry.item.name)
            .collect()
    }

    fn delete(state: &AppState, id: &str) {
        vault::delete_item(&state.db(), &state.vault(), id).unwrap();
    }

    fn pending(state: &AppState) -> usize {
        storage::list_dirty_items(&state.db()).unwrap().len()
    }

    /// Two devices that both hold one synced login.
    async fn two_devices(server: &FakeServer) -> (AppState, AppState, String) {
        let a = new_device();
        let b = second_device(&a);
        let id = save(&a, "GitHub");
        run_with(&a, &signed_in(server)).await.unwrap();
        run_with(&b, &signed_in(server)).await.unwrap();
        (a, b, id)
    }

    #[tokio::test]
    async fn a_delete_gives_way_to_a_newer_edit_and_does_not_block_sync() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;

        rename(&a, &id, "GitHub, edited on A");
        run_with(&a, &auth).await.unwrap();
        delete(&b, &id);
        save(&b, "Made on B");

        let report = run_with(&b, &auth).await.unwrap();

        assert_eq!(report.conflicts, 0, "nothing was copied");
        assert_eq!(names(&b), ["GitHub, edited on A", "Made on B"]);
        assert_eq!(pending(&b), 0, "nothing is stuck waiting");
        run_with(&a, &auth).await.unwrap();
        assert_eq!(names(&a), ["GitHub, edited on A", "Made on B"]);
    }

    #[tokio::test]
    async fn deleting_the_same_item_on_two_devices_does_not_block_sync() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;

        delete(&a, &id);
        run_with(&a, &auth).await.unwrap();
        delete(&b, &id);

        let report = run_with(&b, &auth).await.unwrap();

        assert_eq!(report.conflicts, 0);
        assert!(names(&b).is_empty());
        assert_eq!(pending(&b), 0);
    }

    #[tokio::test]
    async fn an_edit_survives_a_delete_made_elsewhere() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;

        delete(&a, &id);
        run_with(&a, &auth).await.unwrap();
        rename(&b, &id, "GitHub, edited on B");

        assert_eq!(run_with(&b, &auth).await.unwrap().conflicts, 1);
        assert_eq!(names(&b), ["GitHub, edited on B (conflict copy)"]);
        run_with(&b, &auth).await.unwrap();
        run_with(&a, &auth).await.unwrap();
        assert_eq!(names(&a), ["GitHub, edited on B (conflict copy)"]);
    }

    #[tokio::test]
    async fn a_conflict_copy_keeps_fields_this_version_does_not_know() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;
        add_unknown_field(&b, &id);

        rename(&a, &id, "GitHub, edited on A");
        run_with(&a, &auth).await.unwrap();
        assert_eq!(run_with(&b, &auth).await.unwrap().conflicts, 1);

        let copy = vault::list_items(&b.db(), &b.vault())
            .unwrap()
            .into_iter()
            .find(|entry| entry.name.contains("conflict copy"))
            .expect("the edit made on B is kept");
        assert_eq!(stored_json(&b, &copy.id)["from_a_newer_app"], "kept");
    }

    #[tokio::test]
    async fn the_trash_and_a_restore_reach_other_devices_and_look_like_any_edit() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;

        trash_item(&a, &id);
        run_with(&a, &auth).await.unwrap();
        run_with(&b, &auth).await.unwrap();
        assert!(names(&b).is_empty());
        assert_eq!(trashed(&b), ["GitHub"]);
        assert!(!server.item_deleted(&id), "the server is not told");

        trash::restore(&b.db(), &b.vault(), &id).unwrap();
        run_with(&b, &auth).await.unwrap();
        run_with(&a, &auth).await.unwrap();
        assert_eq!(names(&a), ["GitHub"]);
        assert!(trashed(&a).is_empty());
    }

    #[tokio::test]
    async fn moving_an_item_to_the_trash_gives_way_to_a_newer_edit() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;

        rename(&a, &id, "GitHub, edited on A");
        run_with(&a, &auth).await.unwrap();
        trash_item(&b, &id);

        assert_eq!(run_with(&b, &auth).await.unwrap().conflicts, 0);
        assert_eq!(names(&b), ["GitHub, edited on A"]);
        assert!(trashed(&b).is_empty());
        assert_eq!(pending(&b), 0);
    }

    #[tokio::test]
    async fn an_edit_survives_the_trash_elsewhere() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;

        trash_item(&a, &id);
        run_with(&a, &auth).await.unwrap();
        rename(&b, &id, "GitHub, edited on B");

        assert_eq!(run_with(&b, &auth).await.unwrap().conflicts, 1);
        assert_eq!(names(&b), ["GitHub, edited on B (conflict copy)"]);
        assert_eq!(trashed(&b), ["GitHub"]);
    }

    #[tokio::test]
    async fn the_trash_is_cleared_after_thirty_days_by_the_servers_clock_only() {
        const DAY: u64 = 86_400;
        let server = FakeServer::start();
        let (a, b, id) = two_devices(&server).await;
        let kept = save(&a, "Kept");
        // A device whose clock is years behind: by its own date the item is long due.
        trash::put(&a.db(), &a.vault(), &id, 1).unwrap();
        let at = |seconds| Authenticated {
            client: SyncClient::new(&server.url).unwrap(),
            access_token: token_at(seconds),
        };

        // The fake server stamps everything 2026-01-01.
        run_with(&a, &at(SERVER_TIME + 60)).await.unwrap();
        run_with(&a, &at(SERVER_TIME + 29 * DAY)).await.unwrap();
        assert_eq!(trashed(&a), ["GitHub"]);
        // A server that does not say the time removes nothing.
        run_with(&a, &signed_in(&server)).await.unwrap();
        assert_eq!(trashed(&a), ["GitHub"]);

        run_with(&a, &at(SERVER_TIME + 31 * DAY)).await.unwrap();
        assert!(trashed(&a).is_empty());
        assert_eq!(names(&a), ["Kept"]);
        run_with(&a, &at(SERVER_TIME + 31 * DAY)).await.unwrap();
        assert!(server.item_deleted(&id));
        assert!(!server.item_deleted(&kept));
        run_with(&b, &at(SERVER_TIME + 31 * DAY)).await.unwrap();
        assert_eq!(names(&b), ["Kept"]);
        assert!(trashed(&b).is_empty());
    }

    #[tokio::test]
    async fn an_item_restored_elsewhere_is_not_cleared_with_the_trash() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;
        trash_item(&a, &id);
        run_with(&a, &auth).await.unwrap();
        run_with(&b, &auth).await.unwrap();
        trash::restore(&a.db(), &a.vault(), &id).unwrap();
        run_with(&a, &auth).await.unwrap();

        // B still has it in the trash when its first sync after 31 days starts.
        let late = Authenticated {
            client: SyncClient::new(&server.url).unwrap(),
            access_token: token_at(SERVER_TIME + 31 * 86_400),
        };
        run_with(&b, &late).await.unwrap();
        assert_eq!(names(&b), ["GitHub"]);
        assert_eq!(pending(&b), 0);
    }

    #[tokio::test]
    async fn an_item_that_cannot_be_read_does_not_block_sync() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;
        rename(&a, &id, "GitHub, edited on A");
        run_with(&a, &auth).await.unwrap();

        rename(&b, &id, "GitHub, edited on B");
        let mut record = storage::get_item(&b.db(), &id).unwrap().unwrap();
        record.ciphertext[0] ^= 1;
        storage::upsert_item(&b.db(), &record).unwrap();

        run_with(&b, &auth).await.unwrap();
        assert_eq!(names(&b), ["GitHub, edited on A"]);
        assert_eq!(pending(&b), 0);
    }

    #[tokio::test]
    async fn a_locked_vault_keeps_the_local_edit_for_the_next_sync() {
        let server = FakeServer::start();
        let auth = signed_in(&server);
        let (a, b, id) = two_devices(&server).await;
        rename(&a, &id, "GitHub, edited on A");
        run_with(&a, &auth).await.unwrap();
        rename(&b, &id, "GitHub, edited on B");
        let before = storage::get_item(&b.db(), &id).unwrap().unwrap();
        b.vault().lock();

        assert!(matches!(run_with(&b, &auth).await, Err(AppError::Locked)));
        let after = storage::get_item(&b.db(), &id).unwrap().unwrap();
        assert_eq!(after.ciphertext, before.ciphertext);
        assert!(after.dirty);
    }

    fn stored_json(state: &AppState, id: &str) -> serde_json::Value {
        let record = storage::get_item(&state.db(), id).unwrap().unwrap();
        let session = state.vault();
        let plain = vault::decrypt_plaintext(session.vault_key().unwrap(), &record).unwrap();
        serde_json::from_slice(&plain).unwrap()
    }

    /// Edits the item the way a newer version of the app would: with one more field.
    fn add_unknown_field(state: &AppState, id: &str) {
        let mut json = stored_json(state, id);
        json["from_a_newer_app"] = "kept".into();
        let mut record = storage::get_item(&state.db(), id).unwrap().unwrap();
        let session = state.vault();
        let aad = crypto::item_aad(id, &record.item_type, crypto::SCHEMA_VERSION);
        let sealed = crypto::encrypt(
            session.vault_key().unwrap(),
            json.to_string().as_bytes(),
            &aad,
        )
        .unwrap();
        record.ciphertext = sealed.ciphertext;
        record.nonce = sealed.nonce;
        record.dirty = true;
        storage::upsert_item(&state.db(), &record).unwrap();
    }
}
