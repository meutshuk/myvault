//! Scaffolding shared by the command tests: a vault, an account on the fake server and a
//! device signed in to it.

use crate::commands::sync::b64encode;
use crate::crypto;
use crate::state::AppState;
use crate::storage;
use crate::sync;
use crate::sync::fake_server::{Account, FakeServer};
use crate::vault::{self, ItemMeta, ItemPayload};

pub const EMAIL: &str = "owner@example.com";
pub const OLD: &[u8] = b"correct horse battery staple";
pub const NEW: &[u8] = b"a brand new passphrase";

pub fn login_item(name: &str) -> ItemPayload {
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

/// What the server holds for a vault under a password.
pub fn account_for(state: &AppState, password: &[u8]) -> Account {
    let conn = state.db();
    let params = vault::read_kdf_params(&conn).unwrap();
    let wrapped = vault::read_wrapped_vault_key(&conn).unwrap();
    let master = crypto::derive_master_key(password, &params).unwrap();
    Account {
        email: EMAIL.to_string(),
        auth_key: sync::encode_auth_key(&crypto::derive_auth_key(&master).unwrap()),
        kdf_params: serde_json::to_value(&params).unwrap(),
        wrapped_vault_key: b64encode(&wrapped.ciphertext),
        wrapped_nonce: b64encode(&wrapped.nonce),
        ..Default::default()
    }
}

/// Makes this device's vault the account's, the way registering does, and signs it in.
pub fn sign_in(state: &AppState, server: &FakeServer) {
    server.create_account(account_for(state, OLD));
    let conn = state.db();
    let session = state.vault();
    sync::store_account(
        &conn,
        session.vault_key().unwrap(),
        &server.url,
        EMAIL,
        "device-1",
        &server.refresh_token(),
    )
    .unwrap();
}

pub fn new_device() -> AppState {
    let conn = storage::open_in_memory().unwrap();
    vault::create(&conn, OLD).unwrap();
    let state = AppState::new(conn).unwrap();
    vault::unlock(&state.db(), &mut state.vault(), OLD).unwrap();
    state
}

/// A second device with the same vault, as signing in on it would have made.
pub fn second_device(first: &AppState) -> AppState {
    let conn = storage::open_in_memory().unwrap();
    {
        let source = first.db();
        vault::write_vault_material(
            &conn,
            &vault::read_kdf_params(&source).unwrap(),
            &vault::read_wrapped_vault_key(&source).unwrap(),
        )
        .unwrap();
        for record in storage::list_items(&source, true).unwrap() {
            storage::upsert_item(&conn, &record).unwrap();
        }
    }
    let state = AppState::new(conn).unwrap();
    vault::unlock(&state.db(), &mut state.vault(), OLD).unwrap();
    state
}

pub fn save(state: &AppState, name: &str) -> String {
    vault::save_item(&state.db(), &state.vault(), None, &login_item(name)).unwrap()
}

pub fn opens_with(state: &AppState, password: &[u8]) -> bool {
    vault::unlock(&state.db(), &mut vault::VaultSession::default(), password).is_ok()
}
