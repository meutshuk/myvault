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
use crate::vault;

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
                storage::mark_synced(&conn, &record.id, remote.version, &remote.updated_at)?;
                report.pushed += 1;
            }
            Err(remote) => {
                let conn = state.db();
                let session = state.vault();
                let local = vault::get_item(&conn, &session, &record.id)?;
                let copy = local.with_name_suffix(" (conflict copy)");
                vault::save_item(&conn, &session, None, &copy)?;
                attachments::mark_for_reupload(&conn, &copy)?;
                store_remote(
                    &conn,
                    &remote.id,
                    &remote.item_type,
                    &remote.ciphertext,
                    &remote.nonce,
                    remote.version,
                    remote.deleted,
                    &remote.updated_at,
                )?;
                report.conflicts += 1;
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
                store_remote_from(remote, &conn)?;
                report.pulled += 1;
            }
            PullAction::KeepLocalConflict => {
                let conn = state.db();
                let session = state.vault();
                let payload = vault::get_item(&conn, &session, &remote.id)?;
                let copy = payload.with_name_suffix(" (conflict copy)");
                vault::save_item(&conn, &session, None, &copy)?;
                attachments::mark_for_reupload(&conn, &copy)?;
                store_remote_from(remote, &conn)?;
                report.conflicts += 1;
            }
        }
    }
    {
        let conn = state.db();
        sync::store_cursor(&conn, &response.cursor)?;
    }
    report.attachments_missing =
        tolerate(sync_attachments::download_and_clean_up(state, auth).await)?;
    Ok(report)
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

fn store_remote_from(remote: &RemoteItem, conn: &Connection) -> Result<()> {
    store_remote(
        conn,
        &remote.id,
        &remote.item_type,
        &remote.ciphertext,
        &remote.nonce,
        remote.version,
        remote.deleted,
        &remote.updated_at,
    )
}

#[allow(clippy::too_many_arguments)]
fn store_remote(
    conn: &Connection,
    id: &str,
    item_type: &str,
    ciphertext: &str,
    nonce: &str,
    version: i64,
    deleted: bool,
    updated_at: &str,
) -> Result<()> {
    let existing = storage::get_item(conn, id)?;
    let created_at = existing
        .map(|record| record.created_at)
        .unwrap_or_else(|| updated_at.to_string());
    let record = ItemRecord {
        id: id.to_string(),
        item_type: item_type.to_string(),
        ciphertext: b64decode(ciphertext)?,
        nonce: b64decode(nonce)?,
        version,
        deleted,
        dirty: false,
        synced_version: version,
        created_at,
        updated_at: updated_at.to_string(),
    };
    storage::upsert_item(conn, &record)
}
