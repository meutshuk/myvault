use base64::Engine;
use rusqlite::Connection;
use serde::Serialize;
use tauri::State;
use zeroize::Zeroizing;

use crate::crypto;
use crate::error::{AppError, Result};
use crate::state::AppState;
use crate::storage::{self, ItemRecord};
use crate::sync::{
    self, LocalSummary, LoginBody, PullAction, PushRequest, RegisterBody, RemoteItem, SyncClient,
};
use crate::vault;

const B64: base64::engine::general_purpose::GeneralPurpose =
    base64::engine::general_purpose::STANDARD;

fn b64decode(value: &str) -> Result<Vec<u8>> {
    B64.decode(value).map_err(|_| AppError::Server)
}

fn b64encode(value: &[u8]) -> String {
    B64.encode(value)
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncStatus {
    pub configured: bool,
    pub server_url: Option<String>,
    pub email: Option<String>,
    pub device_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncReport {
    pub pushed: usize,
    pub pulled: usize,
    pub conflicts: usize,
}

fn status_from(account: &sync::AccountMeta) -> SyncStatus {
    SyncStatus {
        configured: true,
        server_url: Some(account.server_url.clone()),
        email: Some(account.email.clone()),
        device_id: Some(account.device_id.clone()),
    }
}

#[tauri::command]
pub fn sync_status(state: State<AppState>) -> Result<SyncStatus> {
    let conn = state.db();
    match sync::load_account(&conn)? {
        Some(account) => Ok(status_from(&account)),
        None => Ok(SyncStatus {
            configured: false,
            server_url: None,
            email: None,
            device_id: None,
        }),
    }
}

#[tauri::command]
pub async fn account_register(
    state: State<'_, AppState>,
    server_url: String,
    email: String,
    password: String,
    device_name: Option<String>,
) -> Result<SyncStatus> {
    state.touch();
    let (params, wrapped, vault_key) = {
        let conn = state.db();
        let session = state.vault();
        (
            vault::read_kdf_params(&conn)?,
            vault::read_wrapped_vault_key(&conn)?,
            Zeroizing::new(**session.vault_key()?),
        )
    };

    let password = Zeroizing::new(password);
    let master_key = crypto::derive_master_key(password.as_bytes(), &params)?;
    let auth_key = crypto::derive_auth_key(&master_key)?;

    let client = SyncClient::new(&server_url)?;
    let body = RegisterBody {
        email: email.clone(),
        auth_key: sync::encode_auth_key(&auth_key),
        kdf_params: serde_json::to_value(&params)?,
        wrapped_vault_key: b64encode(&wrapped.ciphertext),
        wrapped_nonce: b64encode(&wrapped.nonce),
        device_name: device_name.unwrap_or_else(|| "MyVault".to_string()),
    };
    let auth = client.register(&body).await?;

    {
        let conn = state.db();
        sync::store_account(
            &conn,
            &vault_key,
            &server_url,
            &email,
            &auth.device_id,
            &auth.refresh_token,
        )?;
    }

    Ok(SyncStatus {
        configured: true,
        server_url: Some(server_url),
        email: Some(email),
        device_id: Some(auth.device_id),
    })
}

#[tauri::command]
pub async fn account_login(
    state: State<'_, AppState>,
    server_url: String,
    email: String,
    password: String,
    device_name: Option<String>,
) -> Result<SyncStatus> {
    state.touch();
    let client = SyncClient::new(&server_url)?;
    let prelogin = client.prelogin(&email).await?;
    let params_value = prelogin.kdf_params.ok_or(AppError::InvalidInput)?;
    let params: crypto::KdfParams =
        serde_json::from_value(params_value).map_err(|_| AppError::Server)?;

    let password = Zeroizing::new(password);
    let master_key = crypto::derive_master_key(password.as_bytes(), &params)?;
    let auth_key = crypto::derive_auth_key(&master_key)?;
    let auth = client
        .login(&LoginBody {
            email: email.clone(),
            auth_key: sync::encode_auth_key(&auth_key),
            device_name: device_name.unwrap_or_else(|| "MyVault".to_string()),
        })
        .await?;

    let wrapped_vault_key = auth.wrapped_vault_key.clone().ok_or(AppError::Server)?;
    let wrapped_nonce = auth.wrapped_nonce.clone().ok_or(AppError::Server)?;
    let wrapped = crypto::Envelope {
        nonce: b64decode(&wrapped_nonce)?,
        ciphertext: b64decode(&wrapped_vault_key)?,
    };

    {
        let conn = state.db();
        vault::write_vault_material(&conn, &params, &wrapped)?;
        let mut session = state.vault();
        vault::unlock(&conn, &mut session, password.as_bytes())?;
        let vault_key = Zeroizing::new(**session.vault_key()?);
        sync::store_account(
            &conn,
            &vault_key,
            &server_url,
            &email,
            &auth.device_id,
            &auth.refresh_token,
        )?;
    }

    Ok(SyncStatus {
        configured: true,
        server_url: Some(server_url),
        email: Some(email),
        device_id: Some(auth.device_id),
    })
}

#[tauri::command]
pub async fn account_logout(state: State<'_, AppState>) -> Result<()> {
    state.touch();
    if let Ok(auth) = authenticated(&state).await {
        let _ = auth.client.logout(&auth.access_token).await;
    }
    let conn = state.db();
    sync::clear_account(&conn)?;
    state.sync().access_token = None;
    Ok(())
}

#[tauri::command]
pub async fn sync_now(state: State<'_, AppState>) -> Result<SyncReport> {
    state.touch();
    let auth = authenticated(&state).await?;
    let mut report = SyncReport {
        pushed: 0,
        pulled: 0,
        conflicts: 0,
    };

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
                store_remote_from(remote, &conn)?;
                report.conflicts += 1;
            }
        }
    }
    {
        let conn = state.db();
        sync::store_cursor(&conn, &response.cursor)?;
    }
    Ok(report)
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

struct Authenticated {
    client: SyncClient,
    access_token: String,
}

async fn authenticated(state: &AppState) -> Result<Authenticated> {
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
