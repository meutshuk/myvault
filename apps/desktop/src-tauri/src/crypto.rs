//! The cryptography lives in `myvault-core` so the browser extension runs the same code.
//! This module re-exports it for the desktop app, with errors turned into `AppError`
//! so call sites (and their tests) are unchanged.

use zeroize::Zeroizing;

use crate::error::Result;

use myvault_core::crypto as core;
pub use myvault_core::crypto::{
    item_aad, AuthKey, Envelope, KdfParams, Key, ATTACHMENT_OVERHEAD, AUTH_KEY_LEN, KEY_LEN,
    SCHEMA_VERSION,
};

pub fn random_bytes<const N: usize>() -> Result<[u8; N]> {
    Ok(core::random_bytes::<N>()?)
}

pub fn derive_master_key(password: &[u8], params: &KdfParams) -> Result<Key> {
    Ok(core::derive_master_key(password, params)?)
}

pub fn generate_key() -> Result<Key> {
    Ok(core::generate_key()?)
}

pub fn derive_auth_key(master_key: &[u8; KEY_LEN]) -> Result<AuthKey> {
    Ok(core::derive_auth_key(master_key)?)
}

pub fn wrap_refresh_token(vault_key: &[u8; KEY_LEN], token: &str) -> Result<Envelope> {
    Ok(core::wrap_refresh_token(vault_key, token)?)
}

pub fn unwrap_refresh_token(vault_key: &[u8; KEY_LEN], envelope: &Envelope) -> Result<String> {
    Ok(core::unwrap_refresh_token(vault_key, envelope)?)
}

pub fn encrypt(key: &[u8; KEY_LEN], plaintext: &[u8], aad: &[u8]) -> Result<Envelope> {
    Ok(core::encrypt(key, plaintext, aad)?)
}

pub fn decrypt(key: &[u8; KEY_LEN], envelope: &Envelope, aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    Ok(core::decrypt(key, envelope, aad)?)
}

pub fn wrap_vault_key(
    master_key: &[u8; KEY_LEN],
    vault_key: &[u8; KEY_LEN],
    params_version: u8,
) -> Result<Envelope> {
    Ok(core::wrap_vault_key(master_key, vault_key, params_version)?)
}

pub fn unwrap_vault_key(
    master_key: &[u8; KEY_LEN],
    envelope: &Envelope,
    params_version: u8,
) -> Result<Key> {
    Ok(core::unwrap_vault_key(
        master_key,
        envelope,
        params_version,
    )?)
}

pub fn seal_attachment(
    key: &[u8; KEY_LEN],
    attachment_id: &str,
    plaintext: &[u8],
) -> Result<Vec<u8>> {
    Ok(core::seal_attachment(key, attachment_id, plaintext)?)
}

pub fn open_attachment(
    key: &[u8; KEY_LEN],
    attachment_id: &str,
    blob: &[u8],
) -> Result<Zeroizing<Vec<u8>>> {
    Ok(core::open_attachment(key, attachment_id, blob)?)
}
