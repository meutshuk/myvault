use base64::Engine;
use tauri::{AppHandle, State};
use zeroize::Zeroizing;

use crate::crypto::SCHEMA_VERSION;
use crate::error::{AppError, Result};
use crate::ssh::keys;
use crate::ssh::session::{self, AuthMaterial, SessionInput, SessionParams};
use crate::state::AppState;
use crate::storage;
use crate::vault::{self, ItemPayload, SshAuth, SshHostKey, SshKeySummary};

#[tauri::command]
pub fn ssh_key_generate(
    state: State<AppState>,
    name: String,
    key_type: String,
) -> Result<SshKeySummary> {
    state.touch();
    let generated = keys::generate(&key_type)?;
    let summary = SshKeySummary {
        key_type: generated.key_type.clone(),
        public_key: generated.public_key.clone(),
        id: String::new(),
    };
    let payload = ItemPayload::SshKey {
        schema_version: SCHEMA_VERSION,
        name,
        key_type: generated.key_type,
        public_key: generated.public_key,
        private_key: generated.private_key,
        passphrase: String::new(),
        notes: String::new(),
    };
    let conn = state.db();
    let session = state.vault();
    let id = vault::save_item(&conn, &session, None, &payload)?;
    Ok(SshKeySummary { id, ..summary })
}

#[tauri::command]
pub fn ssh_key_import(
    state: State<AppState>,
    name: String,
    private_key: String,
    passphrase: String,
) -> Result<SshKeySummary> {
    state.touch();
    let imported = keys::import(&private_key, &passphrase)?;
    let summary = SshKeySummary {
        key_type: imported.key_type.clone(),
        public_key: imported.public_key.clone(),
        id: String::new(),
    };
    let payload = ItemPayload::SshKey {
        schema_version: SCHEMA_VERSION,
        name,
        key_type: imported.key_type,
        public_key: imported.public_key,
        private_key: imported.private_key,
        passphrase,
        notes: String::new(),
    };
    let conn = state.db();
    let session = state.vault();
    let id = vault::save_item(&conn, &session, None, &payload)?;
    Ok(SshKeySummary { id, ..summary })
}

fn gather_session_params(
    conn: &rusqlite::Connection,
    session: &vault::VaultSession,
    host_item_id: &str,
    cols: u32,
    rows: u32,
) -> Result<SessionParams> {
    let host = vault::get_item(conn, session, host_item_id)?;
    let (hostname, port, username, auth, known_keys) = match host {
        ItemPayload::SshHost {
            hostname,
            port,
            username,
            auth,
            host_keys,
            ..
        } => (hostname, port, username, auth, host_keys),
        _ => return Err(AppError::InvalidInput),
    };

    let auth = match auth {
        SshAuth::Key { key_item_id } => {
            let key = vault::get_item(conn, session, &key_item_id)?;
            match key {
                ItemPayload::SshKey {
                    private_key,
                    passphrase,
                    ..
                } => AuthMaterial::Key {
                    private_key: Zeroizing::new(private_key),
                    passphrase: Zeroizing::new(passphrase),
                },
                _ => return Err(AppError::InvalidInput),
            }
        }
        SshAuth::Password { login_item_id } => {
            let login = vault::get_item(conn, session, &login_item_id)?;
            match login {
                ItemPayload::Login { password, .. } => AuthMaterial::Password {
                    password: Zeroizing::new(password),
                },
                _ => return Err(AppError::InvalidInput),
            }
        }
    };

    Ok(SessionParams {
        host_item_id: host_item_id.to_string(),
        hostname,
        port,
        username,
        known_keys,
        auth,
        cols,
        rows,
    })
}

#[tauri::command]
pub fn ssh_connect(
    app: AppHandle,
    state: State<AppState>,
    host_item_id: String,
    cols: Option<u32>,
    rows: Option<u32>,
) -> Result<String> {
    state.touch();
    let params = {
        let conn = state.db();
        let session = state.vault();
        gather_session_params(
            &conn,
            &session,
            &host_item_id,
            cols.unwrap_or(session::DEFAULT_COLS),
            rows.unwrap_or(session::DEFAULT_ROWS),
        )?
    };

    let session_id = uuid::Uuid::new_v4().to_string();
    let (input_tx, input_rx) = tokio::sync::mpsc::unbounded_channel();
    state.ssh().register_session(session_id.clone(), input_tx);
    session::spawn_session(app, session_id.clone(), params, input_rx);
    Ok(session_id)
}

#[tauri::command]
pub fn ssh_respond_hostkey(
    state: State<AppState>,
    session_id: String,
    accept: bool,
    remember: bool,
) -> Result<()> {
    let answer = state.ssh().answer_host_key(&session_id, accept)?;
    if !accept || !remember {
        return Ok(());
    }

    let conn = state.db();
    let session = state.vault();
    let host = vault::get_item(&conn, &session, &answer.host_item_id)?;
    if let ItemPayload::SshHost {
        schema_version,
        name,
        hostname,
        port,
        username,
        auth,
        mut host_keys,
        notes,
    } = host
    {
        let already_known = host_keys
            .iter()
            .any(|key| key.key_type == answer.key_type && key.fingerprint == answer.fingerprint);
        if !already_known {
            host_keys.push(SshHostKey {
                key_type: answer.key_type,
                fingerprint: answer.fingerprint,
                added_at: storage::now(&conn)?,
            });
            let payload = ItemPayload::SshHost {
                schema_version,
                name,
                hostname,
                port,
                username,
                auth,
                host_keys,
                notes,
            };
            vault::save_item(&conn, &session, Some(answer.host_item_id), &payload)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_write(state: State<AppState>, session_id: String, data: String) -> Result<()> {
    state.touch();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| AppError::InvalidInput)?;
    state
        .ssh()
        .send_input(&session_id, SessionInput::Write(bytes))
}

#[tauri::command]
pub fn terminal_resize(
    state: State<AppState>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<()> {
    state
        .ssh()
        .send_input(&session_id, SessionInput::Resize { cols, rows })
}

#[tauri::command]
pub fn terminal_disconnect(state: State<AppState>, session_id: String) -> Result<()> {
    state
        .ssh()
        .send_input(&session_id, SessionInput::Disconnect)
}
