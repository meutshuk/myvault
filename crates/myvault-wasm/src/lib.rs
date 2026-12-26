//! WebAssembly bindings of `myvault-core`, used by the browser extension's background
//! script. This is the only place in the extension that holds keys or decrypts.
//!
//! The surface is deliberately narrow and everything crosses as strings or bytes:
//!
//! * [`PendingUnlock`] holds the Master Key between "derive" and "open the vault key",
//!   and is zeroized as soon as the vault key is open.
//! * [`Session`] holds the Vault Key and does all item encryption and decryption.
//!   It never hands out a plaintext password list; callers ask for one item at a time.
//! * SSH private keys and passphrases are never returned (see `core::item::redacted_view`).
//!
//! Errors carry a fixed message, never anything from the input.

use base64::{engine::general_purpose::STANDARD, Engine};
use myvault_core::crypto::{self, Envelope, KdfParams, Key, AUTH_KEY_LEN, KEY_LEN};
use myvault_core::generator::{self, PasswordOptions};
use myvault_core::item;
use myvault_core::totp;
use myvault_core::trash;
use serde::Serialize;
use serde_json::Value;
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

fn err(message: &str) -> JsError {
    JsError::new(message)
}

/// Accepts the base64 the server and older clients produce: standard or URL-safe,
/// with or without padding.
fn decode_b64(input: &str) -> Result<Vec<u8>, JsError> {
    use base64::engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
    let input = input.trim();
    STANDARD
        .decode(input)
        .or_else(|_| STANDARD_NO_PAD.decode(input))
        .or_else(|_| URL_SAFE.decode(input))
        .or_else(|_| URL_SAFE_NO_PAD.decode(input))
        .map_err(|_| err("invalid base64"))
}

fn envelope(ciphertext_b64: &str, nonce_b64: &str) -> Result<Envelope, JsError> {
    Ok(Envelope {
        nonce: decode_b64(nonce_b64)?,
        ciphertext: decode_b64(ciphertext_b64)?,
    })
}

/// The KDF params as the server returns them: the salt is a list of byte values (how
/// the desktop app writes it) or a base64 string.
fn parse_kdf(kdf_json: &str) -> Result<KdfParams, JsError> {
    let mut value: Value = serde_json::from_str(kdf_json).map_err(|_| err("invalid kdf params"))?;
    if let Some(Value::String(salt)) = value.get("salt").cloned() {
        let bytes = decode_b64(&salt)?;
        value["salt"] = Value::Array(bytes.into_iter().map(Value::from).collect());
    }
    serde_json::from_value(value).map_err(|_| err("invalid kdf params"))
}

#[derive(Serialize)]
struct Sealed {
    ciphertext: String,
    nonce: String,
}

fn sealed(envelope: Envelope) -> Result<String, JsError> {
    serde_json::to_string(&Sealed {
        ciphertext: STANDARD.encode(envelope.ciphertext),
        nonce: STANDARD.encode(envelope.nonce),
    })
    .map_err(|_| err("internal error"))
}

/// The Master Key, between deriving it from the password and opening the vault key.
#[wasm_bindgen]
pub struct PendingUnlock {
    master_key: Option<Key>,
}

#[wasm_bindgen]
impl PendingUnlock {
    /// Runs Argon2id over the master password. This is slow on purpose (about a second).
    pub fn derive(password: &str, kdf_json: &str) -> Result<PendingUnlock, JsError> {
        let params = parse_kdf(kdf_json)?;
        let master_key = crypto::derive_master_key(password.as_bytes(), &params)
            .map_err(|_| err("could not derive the key"))?;
        Ok(PendingUnlock {
            master_key: Some(master_key),
        })
    }

    /// The Auth Key (base64) the server checks at login. It cannot unwrap anything.
    pub fn auth_key(&self) -> Result<String, JsError> {
        let master_key = self
            .master_key
            .as_ref()
            .ok_or_else(|| err("already used"))?;
        let auth_key =
            crypto::derive_auth_key(master_key).map_err(|_| err("could not derive the key"))?;
        debug_assert_eq!(auth_key.len(), AUTH_KEY_LEN);
        Ok(STANDARD.encode(&auth_key[..]))
    }

    /// Opens the wrapped Vault Key, then drops (and zeroizes) the Master Key. Fails with
    /// "wrong password" when the password was wrong; the object is spent either way.
    pub fn open(
        &mut self,
        wrapped_b64: &str,
        nonce_b64: &str,
        params_version: u8,
    ) -> Result<Session, JsError> {
        let master_key = self.master_key.take().ok_or_else(|| err("already used"))?;
        let wrapped = envelope(wrapped_b64, nonce_b64)?;
        let vault_key = crypto::unwrap_vault_key(&master_key, &wrapped, params_version)
            .map_err(|_| err("wrong password"))?;
        Ok(Session { vault_key })
    }
}

/// An unlocked vault: the Vault Key, and the operations that use it.
#[wasm_bindgen]
pub struct Session {
    vault_key: Key,
}

#[wasm_bindgen]
impl Session {
    /// Rebuilds a session from key bytes kept in `storage.session` (memory only), so a
    /// restarted background worker does not ask for the password again.
    pub fn from_key(bytes: &[u8]) -> Result<Session, JsError> {
        let key: [u8; KEY_LEN] = bytes.try_into().map_err(|_| err("invalid key"))?;
        Ok(Session {
            vault_key: Zeroizing::new(key),
        })
    }

    /// The Vault Key bytes, for `storage.session` only. The caller must clear them on lock.
    pub fn export_key(&self) -> Vec<u8> {
        self.vault_key.to_vec()
    }

    fn decrypt(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
    ) -> Result<Zeroizing<Vec<u8>>, JsError> {
        let aad = crypto::item_aad(id, item_type, crypto::SCHEMA_VERSION);
        crypto::decrypt(&self.vault_key, &envelope(ciphertext_b64, nonce_b64)?, &aad)
            .map_err(|_| err("could not decrypt"))
    }

    /// One item as JSON for a list row: names, usernames, URLs and the last four card
    /// digits. No passwords, notes, codes or keys.
    pub fn list_entry(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
    ) -> Result<String, JsError> {
        let plain = self.decrypt(id, item_type, ciphertext_b64, nonce_b64)?;
        let entry = item::list_entry(&plain).map_err(|_| err("invalid item"))?;
        serde_json::to_string(&entry).map_err(|_| err("internal error"))
    }

    /// One item in full as JSON, except SSH private keys and passphrases and a login's old
    /// passwords, of which only the dates are given.
    pub fn view(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
    ) -> Result<String, JsError> {
        let plain = self.decrypt(id, item_type, ciphertext_b64, nonce_b64)?;
        let view = item::redacted_view(&plain).map_err(|_| err("invalid item"))?;
        Ok(view.to_string())
    }

    /// The one-time code of a login for the given time, as JSON
    /// (`{code, period, remaining_secs}`), or an error if the item has none.
    pub fn totp_code(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
        unix_time: f64,
    ) -> Result<String, JsError> {
        let plain = self.decrypt(id, item_type, ciphertext_b64, nonce_b64)?;
        let value: Value = serde_json::from_slice(&plain).map_err(|_| err("invalid item"))?;
        let secret = value
            .get("totp")
            .and_then(Value::as_str)
            .filter(|secret| !secret.trim().is_empty())
            .ok_or_else(|| err("no one-time code"))?;
        let code =
            totp::code_at(secret, unix_time as u64).map_err(|_| err("invalid one-time secret"))?;
        serde_json::to_string(&code).map_err(|_| err("internal error"))
    }

    /// Makes a new item from the fields (JSON). Returns `{item_type, ciphertext, nonce}`.
    pub fn encrypt_new(&self, id: &str, fields_json: &str) -> Result<String, JsError> {
        let fields: Value = serde_json::from_str(fields_json).map_err(|_| err("invalid item"))?;
        let (item_type, plain) = item::new_item_json(&fields).map_err(|e| err(&e.to_string()))?;
        let aad = crypto::item_aad(id, item_type, crypto::SCHEMA_VERSION);
        let envelope =
            crypto::encrypt(&self.vault_key, &plain, &aad).map_err(|_| err("could not encrypt"))?;
        let mut out: Value =
            serde_json::from_str(&sealed(envelope)?).map_err(|_| err("internal error"))?;
        out["item_type"] = Value::from(item_type);
        Ok(out.to_string())
    }

    /// Decrypts an item, changes its JSON, and encrypts it again under a fresh nonce.
    fn reseal(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
        change: impl FnOnce(&[u8]) -> myvault_core::Result<Vec<u8>>,
    ) -> Result<String, JsError> {
        let current = self.decrypt(id, item_type, ciphertext_b64, nonce_b64)?;
        let changed = Zeroizing::new(change(&current).map_err(|e| err(&e.to_string()))?);
        let aad = crypto::item_aad(id, item_type, crypto::SCHEMA_VERSION);
        let envelope = crypto::encrypt(&self.vault_key, &changed, &aad)
            .map_err(|_| err("could not encrypt"))?;
        sealed(envelope)
    }

    /// Edits an item: changes only the given fields (JSON). A login's replaced password goes
    /// to its history, dated `unix_time`. Returns `{ciphertext, nonce}`.
    pub fn encrypt_patch(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
        edit_json: &str,
        unix_time: f64,
    ) -> Result<String, JsError> {
        let edit: Value = serde_json::from_str(edit_json).map_err(|_| err("invalid edit"))?;
        self.reseal(id, item_type, ciphertext_b64, nonce_b64, |json| {
            item::patch_item_json(json, &edit, unix_time as u64)
        })
    }

    /// An item moved to the trash at `unix_time`. Returns `{ciphertext, nonce}`.
    pub fn encrypt_trashed(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
        unix_time: f64,
    ) -> Result<String, JsError> {
        self.reseal(id, item_type, ciphertext_b64, nonce_b64, |json| {
            item::trash_item_json(json, unix_time as u64)
        })
    }

    /// An item taken back out of the trash. Returns `{ciphertext, nonce}`.
    pub fn encrypt_restored(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
    ) -> Result<String, JsError> {
        self.reseal(
            id,
            item_type,
            ciphertext_b64,
            nonce_b64,
            item::restore_item_json,
        )
    }

    /// A login with its old passwords forgotten. Returns `{ciphertext, nonce}`.
    pub fn encrypt_without_old_passwords(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
    ) -> Result<String, JsError> {
        self.reseal(
            id,
            item_type,
            ciphertext_b64,
            nonce_b64,
            item::clear_old_passwords_json,
        )
    }

    /// The password of a login that was replaced at `changed_at`, a date from `view`.
    pub fn old_password(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
        changed_at: f64,
    ) -> Result<String, JsError> {
        let plain = self.decrypt(id, item_type, ciphertext_b64, nonce_b64)?;
        item::old_password(&plain, changed_at as u64).map_err(|_| err("no such password"))
    }

    /// A copy of an item under a new id, for a sync conflict: the same fields with
    /// `name_suffix` added to the name. Returns `{ciphertext, nonce}`.
    pub fn encrypt_copy(
        &self,
        id: &str,
        item_type: &str,
        ciphertext_b64: &str,
        nonce_b64: &str,
        new_id: &str,
        name_suffix: &str,
    ) -> Result<String, JsError> {
        let current = self.decrypt(id, item_type, ciphertext_b64, nonce_b64)?;
        let copy = item::copy_item_json(&current, name_suffix).map_err(|_| err("invalid item"))?;
        let aad = crypto::item_aad(new_id, item_type, crypto::SCHEMA_VERSION);
        let envelope =
            crypto::encrypt(&self.vault_key, &copy, &aad).map_err(|_| err("could not encrypt"))?;
        sealed(envelope)
    }

    /// Wraps the sync refresh token under the Vault Key. Returns `{ciphertext, nonce}`.
    pub fn wrap_refresh_token(&self, token: &str) -> Result<String, JsError> {
        sealed(
            crypto::wrap_refresh_token(&self.vault_key, token)
                .map_err(|_| err("could not encrypt"))?,
        )
    }

    pub fn unwrap_refresh_token(
        &self,
        ciphertext_b64: &str,
        nonce_b64: &str,
    ) -> Result<String, JsError> {
        crypto::unwrap_refresh_token(&self.vault_key, &envelope(ciphertext_b64, nonce_b64)?)
            .map_err(|_| err("could not decrypt"))
    }
}

/// A random password. `options_json` is `{length, uppercase, lowercase, digits, symbols}`.
#[wasm_bindgen]
pub fn generate_password(options_json: &str) -> Result<String, JsError> {
    let options: PasswordOptions =
        serde_json::from_str(options_json).map_err(|_| err("invalid options"))?;
    generator::generate_password(&options).map_err(|_| err("invalid options"))
}

/// Bits of guessing work for generator options (`{length, uppercase, ...}`).
#[wasm_bindgen]
pub fn options_entropy_bits(options_json: &str) -> Result<f64, JsError> {
    let options: PasswordOptions =
        serde_json::from_str(options_json).map_err(|_| err("invalid options"))?;
    Ok(generator::options_entropy_bits(&options))
}

/// A rough strength estimate for a typed password, in bits.
#[wasm_bindgen]
pub fn password_entropy_bits(password: &str) -> f64 {
    generator::password_entropy_bits(password)
}

/// Days until an item that has been in the trash since `since` is removed for good; 0 once
/// it is due. Both are Unix seconds from the same clock. A time that is not a number (a
/// timestamp that could not be read) never makes an item due.
#[wasm_bindgen]
pub fn trash_days_left(since: f64, now: f64) -> u32 {
    if since.is_nan() || now.is_nan() {
        return trash::KEEP_DAYS;
    }
    trash::days_left(since as u64, now as u64)
}

/// Whether a one-time secret or `otpauth://` link is usable; returns its stored form.
#[wasm_bindgen]
pub fn normalize_totp_secret(input: &str) -> Result<String, JsError> {
    let normalized = totp::normalize(input);
    totp::validate(&normalized).map_err(|_| err("invalid one-time secret"))?;
    Ok(normalized)
}
