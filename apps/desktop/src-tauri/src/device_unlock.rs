//! Biometric unlock on the phone: the rules, with no Android in them.
//!
//! The Vault Key is wrapped under a random **device key**. The device key itself is only ever
//! stored encrypted by an Android Keystore key that needs a strong biometric for every use
//! (see `plugins/myvault-android`). So the wrapped Vault Key in `meta` is useless to anyone
//! who cannot make the Keystore decrypt, and the Keystore will only do that after the person
//! authenticates. Nothing here goes to the server or into a backup.
//!
//! The master password stays the root of trust. The record is dropped, and the master password
//! is required again: after a restart, 7 days after the last master-password unlock, after 5
//! failed attempts, when the phone's fingerprints change (the Keystore key dies), after the
//! master password changes or is recovered, and on sign-out. See `docs/SECURITY_MODEL.md`.

// The unlock path that calls most of this exists only in the Android build; the host builds it
// so the rules can be tested here.
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto::{self, Envelope, Key, KEY_LEN};
use crate::error::{AppError, Result};
use crate::storage;

pub const META_DEVICE_UNLOCK: &str = "device_unlock";

/// Biometric unlock stops working this long after the last master-password unlock.
pub const MAX_AGE_SECS: u64 = 7 * 24 * 60 * 60;

/// Failed biometric attempts in a row before the master password is required.
pub const MAX_FAILURES: u32 = 5;

const AAD_PURPOSE: &[u8] = b"myvault:device-unlock:v1";

/// The device key, encrypted by the Keystore. The Keystore chose `iv`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KeystoreBlob {
    pub iv: String,
    pub ciphertext: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Record {
    pub version: u8,
    /// The Vault Key, under the device key, with the account and device in the AAD.
    pub wrapped: Envelope,
    pub keystore: KeystoreBlob,
    /// Unix seconds of the last master-password unlock (or of turning this on).
    pub last_password_unlock: u64,
    /// The phone's boot count then. A different count means the phone restarted.
    pub boot_count: Option<i64>,
    /// Failed biometric attempts since the last success.
    pub failures: u32,
}

/// Why biometric unlock cannot be used right now. Each one means "type the master password".
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Denied {
    Expired,
    Restarted,
    TooManyFailures,
}

/// Who the record belongs to. Binding both into the AAD means a record copied to another
/// account or device does not open.
pub struct Context<'a> {
    pub email: &'a str,
    pub device_id: &'a str,
}

fn aad(context: &Context) -> Vec<u8> {
    let mut aad = AAD_PURPOSE.to_vec();
    for part in [context.email, context.device_id] {
        aad.push(0);
        aad.extend_from_slice(part.as_bytes());
    }
    aad
}

pub fn encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

pub fn decode(text: &str) -> Result<Vec<u8>> {
    STANDARD.decode(text).map_err(|_| AppError::InvalidInput)
}

/// A new random device key, to be handed to the Keystore and then dropped.
pub fn new_device_key() -> Result<Key> {
    crypto::generate_key()
}

/// Wraps the Vault Key under `device_key` into a record that is ready to store.
pub fn new_record(
    vault_key: &[u8; KEY_LEN],
    device_key: &[u8; KEY_LEN],
    keystore: KeystoreBlob,
    context: &Context,
    now: u64,
    boot_count: Option<i64>,
) -> Result<Record> {
    Ok(Record {
        version: 1,
        wrapped: crypto::encrypt(device_key, vault_key, &aad(context))?,
        keystore,
        last_password_unlock: now,
        boot_count,
        failures: 0,
    })
}

/// Whether the record may be used now.
pub fn check(
    record: &Record,
    now: u64,
    boot_count: Option<i64>,
) -> std::result::Result<(), Denied> {
    if record.failures >= MAX_FAILURES {
        return Err(Denied::TooManyFailures);
    }
    // A clock set back would make a stale record look young, so that counts as expired.
    if now < record.last_password_unlock || now - record.last_password_unlock > MAX_AGE_SECS {
        return Err(Denied::Expired);
    }
    // Without a boot count on either side there is no way to tell a restart, so fail closed.
    match (record.boot_count, boot_count) {
        (Some(then), Some(now)) if then == now => Ok(()),
        _ => Err(Denied::Restarted),
    }
}

/// Unwraps the Vault Key with the device key the Keystore gave back.
pub fn open(record: &Record, device_key: &[u8], context: &Context) -> Result<Key> {
    let device_key: [u8; KEY_LEN] = device_key.try_into().map_err(|_| AppError::Decryption)?;
    let plain = crypto::decrypt(&device_key, &record.wrapped, &aad(context))?;
    let bytes: [u8; KEY_LEN] = plain
        .as_slice()
        .try_into()
        .map_err(|_| AppError::Decryption)?;
    Ok(Zeroizing::new(bytes))
}

pub fn load(conn: &Connection) -> Result<Option<Record>> {
    match storage::get_meta(conn, META_DEVICE_UNLOCK)? {
        Some(json) => Ok(serde_json::from_str(&json).ok()),
        None => Ok(None),
    }
}

pub fn save(conn: &Connection, record: &Record) -> Result<()> {
    storage::set_meta(conn, META_DEVICE_UNLOCK, &serde_json::to_string(record)?)
}

pub fn clear(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM meta WHERE key = ?1", [META_DEVICE_UNLOCK])?;
    Ok(())
}

/// A master-password unlock restarts the clock and the failure count, if the feature is on.
pub fn note_password_unlock(conn: &Connection, now: u64, boot_count: Option<i64>) -> Result<()> {
    if let Some(mut record) = load(conn)? {
        record.last_password_unlock = now;
        record.boot_count = boot_count;
        record.failures = 0;
        save(conn, &record)?;
    }
    Ok(())
}

/// Counts failed attempts. Returns true when that was the last allowed, and the record is gone.
pub fn add_failures(conn: &Connection, count: u32) -> Result<bool> {
    let Some(mut record) = load(conn)? else {
        return Ok(true);
    };
    record.failures = record.failures.saturating_add(count);
    if record.failures >= MAX_FAILURES {
        clear(conn)?;
        return Ok(true);
    }
    save(conn, &record)?;
    Ok(false)
}

pub fn reset_failures(conn: &Connection) -> Result<()> {
    if let Some(mut record) = load(conn)? {
        if record.failures != 0 {
            record.failures = 0;
            save(conn, &record)?;
        }
    }
    Ok(())
}

pub fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault;

    const T0: u64 = 1_800_000_000;

    fn context() -> Context<'static> {
        Context {
            email: "me@example.com",
            device_id: "device-1",
        }
    }

    fn keys() -> (Key, Key) {
        (
            crypto::generate_key().unwrap(),
            crypto::generate_key().unwrap(),
        )
    }

    fn blob() -> KeystoreBlob {
        KeystoreBlob {
            iv: encode(&[1; 12]),
            ciphertext: encode(&[2; 48]),
        }
    }

    fn record_with(vault_key: &Key, device_key: &Key) -> Record {
        new_record(vault_key, device_key, blob(), &context(), T0, Some(7)).unwrap()
    }

    fn conn() -> Connection {
        let conn = storage::open_in_memory().unwrap();
        vault::create(&conn, b"correct horse battery staple").unwrap();
        conn
    }

    #[test]
    fn wrap_and_unwrap_round_trip() {
        let (vault_key, device_key) = keys();
        let record = record_with(&vault_key, &device_key);
        let opened = open(&record, &device_key[..], &context()).unwrap();
        assert_eq!(*opened, *vault_key);
    }

    #[test]
    fn the_vault_key_is_not_in_the_record_in_the_clear() {
        let (vault_key, device_key) = keys();
        let json = serde_json::to_string(&record_with(&vault_key, &device_key)).unwrap();
        assert!(!json.contains(&encode(&vault_key[..])));
        assert!(!json.contains(&encode(&device_key[..])));
    }

    #[test]
    fn a_wrong_device_key_is_rejected() {
        let (vault_key, device_key) = keys();
        let record = record_with(&vault_key, &device_key);
        let other = crypto::generate_key().unwrap();
        assert!(open(&record, &other[..], &context()).is_err());
        assert!(open(&record, &device_key[..8], &context()).is_err());
    }

    #[test]
    fn another_account_or_device_does_not_open_the_record() {
        let (vault_key, device_key) = keys();
        let record = record_with(&vault_key, &device_key);
        let other_account = Context {
            email: "you@example.com",
            device_id: "device-1",
        };
        let other_device = Context {
            email: "me@example.com",
            device_id: "device-2",
        };
        assert!(open(&record, &device_key[..], &other_account).is_err());
        assert!(open(&record, &device_key[..], &other_device).is_err());
        // The parts are kept apart, so moving a character between them changes the AAD.
        let shifted = Context {
            email: "me@example.comd",
            device_id: "evice-1",
        };
        assert!(open(&record, &device_key[..], &shifted).is_err());
    }

    #[test]
    fn a_fresh_record_is_usable() {
        let (vault_key, device_key) = keys();
        let record = record_with(&vault_key, &device_key);
        assert_eq!(check(&record, T0 + 60, Some(7)), Ok(()));
    }

    #[test]
    fn it_expires_after_seven_days() {
        let (vault_key, device_key) = keys();
        let record = record_with(&vault_key, &device_key);
        assert_eq!(check(&record, T0 + MAX_AGE_SECS, Some(7)), Ok(()));
        assert_eq!(
            check(&record, T0 + MAX_AGE_SECS + 1, Some(7)),
            Err(Denied::Expired)
        );
    }

    #[test]
    fn a_clock_set_back_counts_as_expired() {
        let (vault_key, device_key) = keys();
        let record = record_with(&vault_key, &device_key);
        assert_eq!(check(&record, T0 - 1, Some(7)), Err(Denied::Expired));
    }

    #[test]
    fn a_restart_requires_the_master_password() {
        let (vault_key, device_key) = keys();
        let record = record_with(&vault_key, &device_key);
        assert_eq!(check(&record, T0, Some(8)), Err(Denied::Restarted));
        assert_eq!(check(&record, T0, None), Err(Denied::Restarted));
        let mut unknown = record;
        unknown.boot_count = None;
        assert_eq!(check(&unknown, T0, None), Err(Denied::Restarted));
    }

    #[test]
    fn five_failures_require_the_master_password() {
        let (vault_key, device_key) = keys();
        let mut record = record_with(&vault_key, &device_key);
        record.failures = MAX_FAILURES - 1;
        assert_eq!(check(&record, T0, Some(7)), Ok(()));
        record.failures = MAX_FAILURES;
        assert_eq!(check(&record, T0, Some(7)), Err(Denied::TooManyFailures));
    }

    #[test]
    fn failures_add_up_and_the_fifth_removes_the_record() {
        let conn = conn();
        let (vault_key, device_key) = keys();
        save(&conn, &record_with(&vault_key, &device_key)).unwrap();

        assert!(!add_failures(&conn, 2).unwrap());
        assert_eq!(load(&conn).unwrap().unwrap().failures, 2);
        assert!(!add_failures(&conn, 2).unwrap());
        assert!(add_failures(&conn, 1).unwrap());
        assert!(load(&conn).unwrap().is_none());
    }

    #[test]
    fn a_success_resets_the_failure_count() {
        let conn = conn();
        let (vault_key, device_key) = keys();
        save(&conn, &record_with(&vault_key, &device_key)).unwrap();
        add_failures(&conn, 3).unwrap();
        reset_failures(&conn).unwrap();
        assert_eq!(load(&conn).unwrap().unwrap().failures, 0);
    }

    #[test]
    fn a_password_unlock_restarts_the_clock_and_the_count() {
        let conn = conn();
        let (vault_key, device_key) = keys();
        save(&conn, &record_with(&vault_key, &device_key)).unwrap();
        add_failures(&conn, 3).unwrap();

        note_password_unlock(&conn, T0 + 5 * 86_400, Some(9)).unwrap();
        let record = load(&conn).unwrap().unwrap();
        assert_eq!(record.last_password_unlock, T0 + 5 * 86_400);
        assert_eq!(record.boot_count, Some(9));
        assert_eq!(record.failures, 0);
        assert_eq!(check(&record, T0 + 11 * 86_400, Some(9)), Ok(()));
    }

    #[test]
    fn a_password_unlock_does_not_turn_the_feature_on() {
        let conn = conn();
        note_password_unlock(&conn, T0, Some(1)).unwrap();
        assert!(load(&conn).unwrap().is_none());
    }

    #[test]
    fn signing_out_removes_the_record() {
        let conn = conn();
        let (vault_key, device_key) = keys();
        save(&conn, &record_with(&vault_key, &device_key)).unwrap();
        storage::reset(&conn).unwrap();
        assert!(load(&conn).unwrap().is_none());
    }

    #[test]
    fn changing_or_recovering_the_master_password_removes_the_record() {
        let conn = conn();
        let (vault_key, device_key) = keys();
        save(&conn, &record_with(&vault_key, &device_key)).unwrap();
        let params = vault::read_kdf_params(&conn).unwrap();
        let wrapped = vault::read_wrapped_vault_key(&conn).unwrap();
        vault::write_vault_material(&conn, &params, &wrapped).unwrap();
        assert!(load(&conn).unwrap().is_none());
    }

    #[test]
    fn an_unreadable_record_counts_as_none() {
        let conn = conn();
        storage::set_meta(&conn, META_DEVICE_UNLOCK, "{not json").unwrap();
        assert!(load(&conn).unwrap().is_none());
    }
}
