use std::collections::HashMap;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::attachments;
use crate::crypto::{self, Envelope, KdfParams, Key, SCHEMA_VERSION};
use crate::device_unlock::now_secs;
use crate::error::{AppError, Result};
use crate::recovery::PendingRecovery;
use crate::storage::{self, ItemRecord};
use crate::totp;

pub const META_KDF_PARAMS: &str = "kdf_params";
pub const META_WRAPPED_VAULT_KEY: &str = "wrapped_vault_key";
pub(crate) const MIN_PASSWORD_LEN: usize = 8;

use myvault_core::item;
pub use myvault_core::item::{ItemMeta, ItemPayload, SshAuth, SshHostKey, ITEM_TYPE_FOLDER};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ItemIndexEntry {
    pub id: String,
    pub item_type: String,
    pub name: String,
    pub username: Option<String>,
    pub subtitle: Option<String>,
    pub favorite: bool,
    pub folder_id: Option<String>,
    /// A small picture of the site (a PNG `data:` URL) the browser extension saved with a login.
    /// Cosmetic and not a secret; the editor never sets it (see `save_edited_item`).
    pub icon: Option<String>,
    /// A login's websites, so that search finds them.
    pub urls: Vec<String>,
    /// Whether a login can make one-time codes. Never the secret or a code.
    pub has_totp: bool,
    /// When this device first had the item, which for one made elsewhere can be later than
    /// when it was made.
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultStatus {
    pub exists: bool,
    pub unlocked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SshKeySummary {
    pub id: String,
    pub key_type: String,
    pub public_key: String,
}

struct UnlockedVault {
    key: Key,
}

#[derive(Default)]
pub struct VaultSession {
    unlocked: Option<UnlockedVault>,
    /// A recovery key that has been shown and not yet activated. It is held here, not beside
    /// the session, so that every way of locking clears it.
    pending_recovery: Option<PendingRecovery>,
    /// A login captured from another app, waiting for the person to confirm. Held here so
    /// that locking wipes it.
    pending_save: Option<crate::autofill::Capture>,
}

impl VaultSession {
    pub fn pending_save(&self) -> Option<&crate::autofill::Capture> {
        self.pending_save.as_ref()
    }

    pub fn set_pending_save(&mut self, capture: crate::autofill::Capture) {
        self.pending_save = Some(capture);
    }

    pub fn take_pending_save(&mut self) -> Option<crate::autofill::Capture> {
        self.pending_save.take()
    }

    pub fn is_unlocked(&self) -> bool {
        self.unlocked.is_some()
    }

    /// Opens the vault with a Vault Key that was recovered another way (biometric unlock).
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub fn unlock_with_key(&mut self, key: Key) {
        self.unlocked = Some(UnlockedVault { key });
    }

    pub fn lock(&mut self) {
        self.unlocked = None;
        self.pending_recovery = None;
        self.pending_save = None;
    }

    pub fn set_pending_recovery(&mut self, pending: PendingRecovery) {
        self.pending_recovery = Some(pending);
    }

    /// The pending recovery key. One that has waited too long is dropped and counts as none.
    pub fn pending_recovery(&mut self, now: std::time::Instant) -> Result<&PendingRecovery> {
        if self
            .pending_recovery
            .as_ref()
            .is_some_and(|p| p.is_expired(now))
        {
            self.pending_recovery = None;
        }
        self.pending_recovery.as_ref().ok_or(AppError::InvalidInput)
    }

    /// Drops the pending key, whichever it is.
    pub fn discard_pending_recovery(&mut self) {
        self.pending_recovery = None;
    }

    /// Drops the pending key, but only the one that started at `started`, so that finishing
    /// one cannot discard a newer one made in the meantime.
    pub fn clear_pending_recovery(&mut self, started: std::time::Instant) {
        if self
            .pending_recovery
            .as_ref()
            .is_some_and(|p| p.started == started)
        {
            self.pending_recovery = None;
        }
    }

    fn key(&self) -> Result<&Key> {
        self.unlocked
            .as_ref()
            .map(|unlocked| &unlocked.key)
            .ok_or(AppError::Locked)
    }

    pub fn vault_key(&self) -> Result<&Key> {
        self.key()
    }
}

pub fn exists(conn: &Connection) -> Result<bool> {
    Ok(storage::get_meta(conn, META_KDF_PARAMS)?.is_some())
}

pub fn read_kdf_params(conn: &Connection) -> Result<KdfParams> {
    let json = storage::get_meta(conn, META_KDF_PARAMS)?.ok_or(AppError::VaultMissing)?;
    Ok(serde_json::from_str(&json)?)
}

pub fn read_wrapped_vault_key(conn: &Connection) -> Result<Envelope> {
    let json = storage::get_meta(conn, META_WRAPPED_VAULT_KEY)?.ok_or(AppError::VaultMissing)?;
    Ok(serde_json::from_str(&json)?)
}

pub fn write_vault_material(
    conn: &Connection,
    params: &KdfParams,
    wrapped: &Envelope,
) -> Result<()> {
    storage::set_meta(conn, META_KDF_PARAMS, &serde_json::to_string(params)?)?;
    storage::set_meta(
        conn,
        META_WRAPPED_VAULT_KEY,
        &serde_json::to_string(wrapped)?,
    )?;
    // A new or different master-password wrap (a change, a recovery, another device's change
    // arriving) ends biometric unlock: the master password has to be typed once more.
    crate::device_unlock::clear(conn)?;
    Ok(())
}

pub fn status(conn: &Connection, session: &VaultSession) -> Result<VaultStatus> {
    Ok(VaultStatus {
        exists: exists(conn)?,
        unlocked: session.is_unlocked(),
    })
}

pub fn create(conn: &Connection, password: &[u8]) -> Result<()> {
    if exists(conn)? {
        return Err(AppError::VaultExists);
    }
    if password.len() < MIN_PASSWORD_LEN {
        return Err(AppError::InvalidInput);
    }
    let params = KdfParams::recommended()?;
    let master_key = crypto::derive_master_key(password, &params)?;
    let vault_key = crypto::generate_key()?;
    let wrapped = crypto::wrap_vault_key(&master_key, &vault_key, params.version)?;
    storage::set_meta(conn, META_KDF_PARAMS, &serde_json::to_string(&params)?)?;
    storage::set_meta(
        conn,
        META_WRAPPED_VAULT_KEY,
        &serde_json::to_string(&wrapped)?,
    )?;
    Ok(())
}

pub fn unlock(conn: &Connection, session: &mut VaultSession, password: &[u8]) -> Result<()> {
    let params_json = storage::get_meta(conn, META_KDF_PARAMS)?.ok_or(AppError::VaultMissing)?;
    let params: KdfParams = serde_json::from_str(&params_json)?;
    let wrapped_json =
        storage::get_meta(conn, META_WRAPPED_VAULT_KEY)?.ok_or(AppError::VaultMissing)?;
    let wrapped: Envelope = serde_json::from_str(&wrapped_json)?;
    let master_key = crypto::derive_master_key(password, &params)?;
    let vault_key = crypto::unwrap_vault_key(&master_key, &wrapped, params.version)
        .map_err(|_| AppError::InvalidPassword)?;
    session.unlocked = Some(UnlockedVault { key: vault_key });
    Ok(())
}

/// A new master password, worked out but not yet written anywhere. Changing the password
/// means asking the server first and only then writing this to the device, so that a
/// refused or unreachable server leaves everything as it was.
pub struct PasswordChange {
    pub params: KdfParams,
    pub wrapped: Envelope,
    /// Proves to the server that the person knows the current password.
    pub current_auth_key: crypto::AuthKey,
    pub new_auth_key: crypto::AuthKey,
}

/// Checks `password` against the unlocked vault and returns the master key it makes.
///
/// The password has to open this vault, not just any wrap that happens to be stored.
fn verify_password(conn: &Connection, session: &VaultSession, password: &[u8]) -> Result<Key> {
    let vault_key = session.vault_key()?;
    let params = read_kdf_params(conn)?;
    let wrapped = read_wrapped_vault_key(conn)?;
    let master = crypto::derive_master_key(password, &params)?;
    let unwrapped = crypto::unwrap_vault_key(&master, &wrapped, params.version)
        .map_err(|_| AppError::InvalidPassword)?;
    if *unwrapped != **vault_key {
        return Err(AppError::InvalidPassword);
    }
    Ok(master)
}

/// Checks the master password of the unlocked vault and returns the key that proves to the
/// server that the person knows it.
pub fn current_auth_key(
    conn: &Connection,
    session: &VaultSession,
    password: &[u8],
) -> Result<crypto::AuthKey> {
    crypto::derive_auth_key(&*verify_password(conn, session, password)?)
}

/// Checks the current password and works out what changing to `new` would store.
///
/// The Vault Key stays the same: only the wrap around it changes, with fresh KDF parameters
/// (so a fresh salt), so no item is re-encrypted.
pub fn prepare_password_change(
    conn: &Connection,
    session: &VaultSession,
    current: &[u8],
    new: &[u8],
) -> Result<PasswordChange> {
    let vault_key = session.vault_key()?;
    if new.len() < MIN_PASSWORD_LEN || new == current {
        return Err(AppError::InvalidInput);
    }
    let current_master = verify_password(conn, session, current)?;

    let new_params = KdfParams::recommended()?;
    let new_master = crypto::derive_master_key(new, &new_params)?;
    Ok(PasswordChange {
        wrapped: crypto::wrap_vault_key(&new_master, vault_key, new_params.version)?,
        current_auth_key: crypto::derive_auth_key(&current_master)?,
        new_auth_key: crypto::derive_auth_key(&new_master)?,
        params: new_params,
    })
}

/// Stores a prepared change on this device.
pub fn apply_password_change(conn: &Connection, change: &PasswordChange) -> Result<()> {
    write_vault_material(conn, &change.params, &change.wrapped)
}

/// Calls `visit` with every item of the types `wanted` that this build can read. The others
/// are not even decrypted, so a damaged one does not matter to a caller that skips it.
///
/// A record that decrypts to a type or shape this build does not know (an item from a newer
/// app) is left out rather than failing the whole vault. One that fails to decrypt is still
/// an error: that is tampering or a wrong key, not a new type.
pub(crate) fn for_each_item(
    conn: &Connection,
    session: &VaultSession,
    wanted: impl Fn(&str) -> bool,
    mut visit: impl FnMut(&ItemRecord, ItemPayload) -> Result<()>,
) -> Result<()> {
    let key = session.key()?;
    for record in storage::list_items(conn, false)? {
        if !wanted(&record.item_type) {
            continue;
        }
        match decrypt_payload(key, &record) {
            Ok(payload) => visit(&record, payload)?,
            Err(AppError::Serde(_)) => crate::logging::event("item-skipped"),
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

/// Every item in use. The ones in the trash are in `trash::list`.
pub fn list_items(conn: &Connection, session: &VaultSession) -> Result<Vec<ItemIndexEntry>> {
    let mut entries = Vec::new();
    for_each_item(conn, session, not_a_folder, |record, payload| {
        if !in_trash(&payload) {
            entries.push(index_entry(record, &payload));
        }
        Ok(())
    })?;
    Ok(entries)
}

pub(crate) fn not_a_folder(item_type: &str) -> bool {
    item_type != ITEM_TYPE_FOLDER
}

pub(crate) fn in_trash(payload: &ItemPayload) -> bool {
    payload.meta().trashed_at.is_some()
}

/// What matching needs to know about a login: no password, no notes, no one-time secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginRef {
    pub id: String,
    pub name: String,
    pub username: String,
    pub urls: Vec<String>,
    pub favorite: bool,
    pub icon: Option<String>,
}

/// Every login in use, for the autofill matcher. Other item types, logins in the trash and
/// items from a newer app that this build cannot read are left out, as in `list_items`.
pub fn list_logins(conn: &Connection, session: &VaultSession) -> Result<Vec<LoginRef>> {
    let mut logins = Vec::new();
    let login = |kind: &str| kind == item::ITEM_TYPE_LOGIN;
    for_each_item(conn, session, login, |record, payload| {
        if in_trash(&payload) {
            return Ok(());
        }
        if let ItemPayload::Login {
            name,
            username,
            urls,
            meta,
            ..
        } = payload
        {
            logins.push(LoginRef {
                id: record.id.clone(),
                name,
                username,
                urls,
                favorite: meta.favorite,
                icon: meta.icon,
            });
        }
        Ok(())
    })?;
    Ok(logins)
}

/// Loads an item, changes its organisation data, and saves it again. Saving bumps the
/// version and marks it dirty, so the change syncs like any other edit. The secrets
/// are decrypted and re-encrypted here and never leave Rust.
fn update_meta(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    change: impl FnOnce(&mut ItemMeta),
) -> Result<()> {
    let mut payload = get_live_item(conn, session, id)?;
    change(payload.meta_mut().ok_or(AppError::InvalidInput)?);
    save_item(conn, session, Some(id.to_string()), &payload)?;
    Ok(())
}

pub fn set_favorite(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    favorite: bool,
) -> Result<()> {
    update_meta(conn, session, id, |meta| meta.favorite = favorite)
}

pub fn set_folder(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    folder_id: Option<String>,
) -> Result<()> {
    session.key()?;
    if let Some(folder_id) = &folder_id {
        live_folder(conn, folder_id)?;
    }
    update_meta(conn, session, id, |meta| meta.folder_id = folder_id)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FolderEntry {
    pub id: String,
    pub name: String,
}

fn live_folder(conn: &Connection, id: &str) -> Result<ItemRecord> {
    storage::get_item(conn, id)?
        .filter(|record| !record.deleted && record.item_type == ITEM_TYPE_FOLDER)
        .ok_or(AppError::ItemNotFound)
}

/// All folders, sorted by name.
pub fn list_folders(conn: &Connection, session: &VaultSession) -> Result<Vec<FolderEntry>> {
    let key = session.key()?;
    let mut folders = Vec::new();
    for record in storage::list_items(conn, false)? {
        if record.item_type != ITEM_TYPE_FOLDER {
            continue;
        }
        match decrypt_payload(key, &record) {
            Ok(payload) => folders.push(FolderEntry {
                id: record.id.clone(),
                name: payload.name().to_string(),
            }),
            Err(AppError::Serde(_)) => crate::logging::event("item-skipped"),
            Err(error) => return Err(error),
        }
    }
    folders.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(folders)
}

/// Creates a folder, or renames the one with this id.
pub fn save_folder(
    conn: &Connection,
    session: &VaultSession,
    id: Option<String>,
    name: &str,
) -> Result<String> {
    session.key()?;
    if let Some(existing) = &id {
        live_folder(conn, existing)?;
    }
    let payload = ItemPayload::Folder {
        schema_version: SCHEMA_VERSION,
        name: name.trim().to_string(),
    };
    save_item(conn, session, id, &payload)
}

/// Deletes a folder. Items in it are kept and move to "No folder". It is one
/// transaction, so a failure part-way leaves the folder and its items as they were.
pub fn delete_folder(conn: &Connection, session: &VaultSession, id: &str) -> Result<()> {
    let key = session.key()?;
    live_folder(conn, id)?;
    let transaction = conn.unchecked_transaction()?;
    for record in storage::list_items(conn, false)? {
        if record.item_type == ITEM_TYPE_FOLDER {
            continue;
        }
        let mut payload = match decrypt_payload(key, &record) {
            Ok(payload) => payload,
            Err(AppError::Serde(_)) => continue,
            Err(error) => return Err(error),
        };
        let in_folder = payload.meta().folder_id.as_deref() == Some(id);
        if let (true, Some(meta)) = (in_folder, payload.meta_mut()) {
            meta.folder_id = None;
            save_item(conn, session, Some(record.id.clone()), &payload)?;
        }
    }
    delete_item(conn, session, id)?;
    transaction.commit()?;
    Ok(())
}

/// An item being imported. `source_id` is the id it had where it came from (a backup
/// or another app's export); other imported items point at it by that id.
pub struct ImportEntry {
    pub source_id: Option<String>,
    pub payload: ItemPayload,
}

/// Saves imported items as new items, all or nothing. Every item gets a new id, so
/// folder and SSH host references are rewritten to the new ids: folders are saved
/// first, then everything else, then SSH hosts (which point at keys and logins).
pub fn import_items(
    conn: &Connection,
    session: &VaultSession,
    mut entries: Vec<ImportEntry>,
) -> Result<()> {
    session.key()?;
    let transaction = conn.unchecked_transaction()?;
    let rank = |payload: &ItemPayload| match payload {
        ItemPayload::Folder { .. } => 0,
        ItemPayload::SshHost { .. } => 2,
        _ => 1,
    };
    // A stable sort keeps the original order inside each group.
    entries.sort_by_key(|entry| rank(&entry.payload));

    let mut new_ids: HashMap<String, String> = HashMap::new();
    for entry in entries {
        let mut payload = entry.payload;
        if let Some(meta) = payload.meta_mut() {
            // A folder the import does not contain leaves the item without one.
            meta.folder_id = meta
                .folder_id
                .take()
                .and_then(|old| new_ids.get(&old).cloned());
            // Files are not part of an import, so their references would point nowhere.
            meta.attachments.clear();
        }
        if let ItemPayload::SshHost { auth, .. } = &mut payload {
            let reference = match auth {
                SshAuth::Key { key_item_id } => key_item_id,
                SshAuth::Password { login_item_id } => login_item_id,
            };
            if let Some(new_id) = new_ids.get(reference.as_str()) {
                *reference = new_id.clone();
            }
        }
        let new_id = save_item(conn, session, None, &payload)?;
        if let Some(old_id) = entry.source_id {
            new_ids.insert(old_id, new_id);
        }
    }
    transaction.commit()?;
    Ok(())
}

/// An item, in the trash or not. Whatever uses or changes an item, rather than showing it,
/// wants `get_live_item`.
pub fn get_item(conn: &Connection, session: &VaultSession, id: &str) -> Result<ItemPayload> {
    let key = session.key()?;
    let record = storage::get_item(conn, id)?
        .filter(|record| !record.deleted)
        .ok_or(AppError::ItemNotFound)?;
    decrypt_payload(key, &record)
}

/// An item in use. One in the trash counts as not there: it is not filled into a page or
/// an app, not used to connect and not changed until it is restored.
pub fn get_live_item(conn: &Connection, session: &VaultSession, id: &str) -> Result<ItemPayload> {
    let payload = get_item(conn, session, id)?;
    if in_trash(&payload) {
        return Err(AppError::ItemNotFound);
    }
    Ok(payload)
}

/// An item for the page to show: everything but a login's old passwords.
pub fn item_for_display(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
) -> Result<ItemPayload> {
    let mut payload = get_item(conn, session, id)?;
    if let Some(meta) = payload.meta_mut() {
        meta.password_history.clear();
    }
    Ok(payload)
}

/// When each old password of a login was replaced, newest first, in Unix seconds.
pub fn old_password_dates(conn: &Connection, session: &VaultSession, id: &str) -> Result<Vec<u64>> {
    let payload = get_item(conn, session, id)?;
    let history = &payload.meta().password_history;
    Ok(history.iter().map(|old| old.changed_at).collect())
}

/// The password that was replaced at `changed_at`.
pub fn old_password(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    changed_at: u64,
) -> Result<String> {
    let record = storage::get_item(conn, id)?
        .filter(|record| !record.deleted)
        .ok_or(AppError::ItemNotFound)?;
    let plaintext = decrypt_plaintext(session.key()?, &record)?;
    Ok(item::old_password(&plaintext, changed_at)?)
}

pub fn clear_old_passwords(conn: &Connection, session: &VaultSession, id: &str) -> Result<()> {
    get_live_item(conn, session, id)?;
    rewrite_item(conn, session, id, item::clear_old_passwords_json)
}

/// Saves an item the person edited. The files of an item are not part of editing, only
/// the attachment commands change them, so whatever list the editor sent back is
/// replaced by the stored one (none, for a new item). The same goes for its old passwords.
/// Saving an item that another device moved to the trash meanwhile brings it back.
pub fn save_edited_item(
    conn: &Connection,
    session: &VaultSession,
    id: Option<String>,
    payload: &ItemPayload,
) -> Result<String> {
    let mut payload = payload.clone();
    // What the editor does not own: the files an item holds (the attachment commands change
    // those) and the site icon (the browser extension sets it). Both come from what is stored,
    // never from what the editor sent, so an edit neither loses them nor invents them.
    let (attachments, icon) = match &id {
        Some(existing) => {
            let stored = get_item(conn, session, existing)?;
            (
                stored.meta().attachments.clone(),
                stored.meta().icon.clone(),
            )
        }
        None => (Vec::new(), None),
    };
    if let Some(meta) = payload.meta_mut() {
        meta.attachments = attachments;
        meta.icon = icon;
        meta.trashed_at = None;
        // For an item that exists, `save_item` puts the stored ones back.
        meta.password_history.clear();
    }
    save_item(conn, session, id, &payload)
}

pub fn save_item(
    conn: &Connection,
    session: &VaultSession,
    id: Option<String>,
    payload: &ItemPayload,
) -> Result<String> {
    let key = session.key()?;
    let mut payload = payload.clone();
    payload.normalize();
    payload.validate()?;

    match id {
        Some(id) => {
            let stored = storage::get_item(conn, &id)?.ok_or(AppError::ItemNotFound)?;
            // Fields a newer app added are not in `payload`; they are carried over here.
            let plaintext = Zeroizing::new(item::resave_item_json(
                &decrypt_plaintext(key, &stored)?,
                &payload,
                now_secs(),
            )?);
            write_item(conn, key, id, payload.type_str(), &plaintext, Some(&stored))
        }
        None => {
            let plaintext = Zeroizing::new(serde_json::to_vec(&payload)?);
            let id = uuid::Uuid::new_v4().to_string();
            write_item(conn, key, id, payload.type_str(), &plaintext, None)
        }
    }
}

/// Saves a live item again with its decrypted JSON changed by `change`. For changes that
/// must not depend on this version knowing every field, or the type, of the item.
pub(crate) fn rewrite_item(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    change: impl FnOnce(&[u8]) -> myvault_core::Result<Vec<u8>>,
) -> Result<()> {
    let key = session.key()?;
    let stored = storage::get_item(conn, id)?
        .filter(|record| !record.deleted)
        .ok_or(AppError::ItemNotFound)?;
    let plaintext = Zeroizing::new(change(&decrypt_plaintext(key, &stored)?)?);
    let id = id.to_string();
    write_item(conn, key, id, &stored.item_type, &plaintext, Some(&stored))?;
    Ok(())
}

/// Saves a stored record again as a new item with `suffix` added to its name, for a sync
/// conflict. Every field is kept, including ones this version does not know.
pub(crate) fn save_copy(
    conn: &Connection,
    session: &VaultSession,
    record: &ItemRecord,
    suffix: &str,
) -> Result<ItemPayload> {
    let key = session.key()?;
    let plaintext = Zeroizing::new(item::copy_item_json(
        &decrypt_plaintext(key, record)?,
        suffix,
    )?);
    let copy = serde_json::from_slice(&plaintext)?;
    let id = uuid::Uuid::new_v4().to_string();
    write_item(conn, key, id, &record.item_type, &plaintext, None)?;
    Ok(copy)
}

/// Encrypts an item's plaintext and stores it as a local change, on top of the version
/// that is `stored` now (none, for a new item).
fn write_item(
    conn: &Connection,
    key: &Key,
    id: String,
    item_type: &str,
    plaintext: &[u8],
    stored: Option<&ItemRecord>,
) -> Result<String> {
    let aad = crypto::item_aad(&id, item_type, SCHEMA_VERSION);
    let envelope = crypto::encrypt(key, plaintext, &aad)?;
    let now = storage::now(conn)?;
    let record = ItemRecord {
        id: id.clone(),
        item_type: item_type.to_string(),
        ciphertext: envelope.ciphertext,
        nonce: envelope.nonce,
        version: stored.map_or(1, |record| record.version + 1),
        deleted: false,
        dirty: true,
        synced_version: stored.map_or(0, |record| record.synced_version),
        created_at: stored.map_or_else(|| now.clone(), |record| record.created_at.clone()),
        updated_at: now,
    };
    storage::upsert_item(conn, &record)?;
    Ok(id)
}

/// The one-time code for a login right now. The secret itself stays in the vault.
pub fn item_totp(conn: &Connection, session: &VaultSession, id: &str) -> Result<totp::TotpCode> {
    match get_item(conn, session, id)? {
        ItemPayload::Login { totp, .. } if !totp.trim().is_empty() => {
            Ok(totp::current_code(&totp)?)
        }
        _ => Err(AppError::InvalidInput),
    }
}

pub fn delete_item(conn: &Connection, session: &VaultSession, id: &str) -> Result<()> {
    session.key()?;
    let record = storage::get_item(conn, id)?.ok_or(AppError::ItemNotFound)?;
    store_tombstone(conn, record)?;
    release_files(conn, session);
    Ok(())
}

/// Marks a record deleted, as a local change. Follow it with `release_files`.
pub(crate) fn store_tombstone(conn: &Connection, record: ItemRecord) -> Result<()> {
    let tombstone = ItemRecord {
        deleted: true,
        version: record.version + 1,
        dirty: true,
        updated_at: storage::now(conn)?,
        ..record
    };
    storage::upsert_item(conn, &tombstone)
}

/// Lets go of the files that nothing refers to any more, after items were deleted.
pub(crate) fn release_files(conn: &Connection, session: &VaultSession) {
    // The item's files may be free to go. If that cannot be worked out (a record that
    // will not decrypt), the blobs stay and a later sweep deals with them; the delete
    // itself must not fail over it.
    if attachments::sweep(conn, session).is_err() {
        crate::logging::event("attachment-sweep-skipped");
    }
}

pub(crate) fn index_entry(record: &ItemRecord, payload: &ItemPayload) -> ItemIndexEntry {
    let (urls, has_totp) = match payload {
        ItemPayload::Login { urls, totp, .. } => (urls.clone(), !totp.trim().is_empty()),
        _ => (Vec::new(), false),
    };
    ItemIndexEntry {
        id: record.id.clone(),
        item_type: record.item_type.clone(),
        name: payload.name().to_string(),
        username: payload.username().map(str::to_string),
        subtitle: payload.subtitle(),
        favorite: payload.meta().favorite,
        folder_id: payload.meta().folder_id.clone(),
        icon: payload.meta().icon.clone(),
        urls,
        has_totp,
        created_at: record.created_at.clone(),
        updated_at: record.updated_at.clone(),
    }
}

/// The decrypted JSON of a record, whatever type it is.
pub(crate) fn decrypt_plaintext(key: &Key, record: &ItemRecord) -> Result<Zeroizing<Vec<u8>>> {
    let aad = crypto::item_aad(&record.id, &record.item_type, SCHEMA_VERSION);
    let envelope = Envelope {
        nonce: record.nonce.clone(),
        ciphertext: record.ciphertext.clone(),
    };
    crypto::decrypt(key, &envelope, &aad)
}

fn decrypt_payload(key: &Key, record: &ItemRecord) -> Result<ItemPayload> {
    let plaintext = decrypt_plaintext(key, record)?;
    let payload: ItemPayload = serde_json::from_slice(&plaintext)?;
    if payload.schema_version() != SCHEMA_VERSION {
        return Err(AppError::Crypto);
    }
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unlocked_session(conn: &Connection) -> VaultSession {
        let mut session = VaultSession::default();
        create(conn, b"correct horse battery staple").unwrap();
        unlock(conn, &mut session, b"correct horse battery staple").unwrap();
        session
    }

    fn login(name: &str) -> ItemPayload {
        ItemPayload::Login {
            schema_version: SCHEMA_VERSION,
            totp: String::new(),
            meta: Default::default(),
            name: name.to_string(),
            username: "user@example.com".to_string(),
            password: "s3cret".to_string(),
            urls: vec!["example.com".to_string()],
            notes: String::new(),
        }
    }

    #[test]
    fn create_then_unlock_succeeds() {
        let conn = storage::open_in_memory().unwrap();
        create(&conn, b"correct horse battery staple").unwrap();
        let mut session = VaultSession::default();
        unlock(&conn, &mut session, b"correct horse battery staple").unwrap();
        assert!(session.is_unlocked());
    }

    #[test]
    fn create_twice_is_rejected() {
        let conn = storage::open_in_memory().unwrap();
        create(&conn, b"correct horse battery staple").unwrap();
        assert!(matches!(
            create(&conn, b"another password"),
            Err(AppError::VaultExists)
        ));
    }

    #[test]
    fn short_password_is_rejected() {
        let conn = storage::open_in_memory().unwrap();
        assert!(matches!(
            create(&conn, b"short"),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn wrong_password_is_rejected() {
        let conn = storage::open_in_memory().unwrap();
        create(&conn, b"correct horse battery staple").unwrap();
        let mut session = VaultSession::default();
        assert!(matches!(
            unlock(&conn, &mut session, b"wrong password here"),
            Err(AppError::InvalidPassword)
        ));
        assert!(!session.is_unlocked());
    }

    #[test]
    fn unlock_without_vault_fails() {
        let conn = storage::open_in_memory().unwrap();
        let mut session = VaultSession::default();
        assert!(matches!(
            unlock(&conn, &mut session, b"whatever"),
            Err(AppError::VaultMissing)
        ));
    }

    #[test]
    fn locked_session_denies_item_access() {
        let conn = storage::open_in_memory().unwrap();
        create(&conn, b"correct horse battery staple").unwrap();
        let session = VaultSession::default();
        assert!(matches!(list_items(&conn, &session), Err(AppError::Locked)));
        assert!(matches!(
            get_item(&conn, &session, "missing"),
            Err(AppError::Locked)
        ));
        assert!(matches!(
            save_item(&conn, &session, None, &login("x")),
            Err(AppError::Locked)
        ));
        assert!(matches!(
            delete_item(&conn, &session, "missing"),
            Err(AppError::Locked)
        ));
    }

    #[test]
    fn lock_zeroizes_session_and_denies_access() {
        let conn = storage::open_in_memory().unwrap();
        let mut session = unlocked_session(&conn);
        save_item(&conn, &session, None, &login("GitHub")).unwrap();
        session.lock();
        assert!(!session.is_unlocked());
        assert!(matches!(list_items(&conn, &session), Err(AppError::Locked)));
    }

    #[test]
    fn item_roundtrip_through_disk_payload() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();

        let fetched = get_item(&conn, &session, &id).unwrap();
        assert_eq!(fetched, login("GitHub"));
        assert_eq!(fetched.field("password"), Some("s3cret"));
        assert_eq!(fetched.field("nope"), None);

        let index = list_items(&conn, &session).unwrap();
        assert_eq!(index.len(), 1);
        assert_eq!(index[0].name, "GitHub");
        assert_eq!(index[0].username.as_deref(), Some("user@example.com"));
    }

    #[test]
    fn update_bumps_version_and_preserves_id() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let first_version = storage::get_item(&conn, &id).unwrap().unwrap().version;

        let updated = save_item(&conn, &session, Some(id.clone()), &login("GitHub work")).unwrap();
        assert_eq!(updated, id);

        let record = storage::get_item(&conn, &id).unwrap().unwrap();
        assert_eq!(record.version, first_version + 1);
        assert_eq!(
            get_item(&conn, &session, &id).unwrap().name(),
            "GitHub work"
        );
    }

    #[test]
    fn delete_marks_tombstone_and_bumps_version() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let version = storage::get_item(&conn, &id).unwrap().unwrap().version;

        delete_item(&conn, &session, &id).unwrap();

        let record = storage::get_item(&conn, &id).unwrap().unwrap();
        assert!(record.deleted);
        assert_eq!(record.version, version + 1);
        assert!(list_items(&conn, &session).unwrap().is_empty());
        assert!(matches!(
            get_item(&conn, &session, &id),
            Err(AppError::ItemNotFound)
        ));
    }

    #[test]
    fn empty_name_is_rejected() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        assert!(matches!(
            save_item(&conn, &session, None, &login("   ")),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn editing_a_synced_item_keeps_its_synced_version() {
        // The push sends `synced_version` as the base version. If an edit reset
        // it to 0, the server would answer 409 and every edit of a synced item
        // would turn into a conflict copy.
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let sent = storage::get_item(&conn, &id).unwrap().unwrap();
        storage::mark_synced(&conn, &sent, 3, "2026-01-01T00:00:00.000Z").unwrap();

        save_item(&conn, &session, Some(id.clone()), &login("GitHub work")).unwrap();

        let record = storage::get_item(&conn, &id).unwrap().unwrap();
        assert_eq!(record.synced_version, 3);
        assert_eq!(record.version, 4);
        assert!(record.dirty);
    }

    #[test]
    fn stored_ciphertext_does_not_contain_plaintext() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let record = storage::get_item(&conn, &id).unwrap().unwrap();

        let haystack = String::from_utf8_lossy(&record.ciphertext);
        assert!(!haystack.contains("s3cret"));
        assert!(!haystack.contains("GitHub"));
        assert!(!haystack.contains("user@example.com"));
    }

    fn ssh_key(name: &str) -> ItemPayload {
        ItemPayload::SshKey {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: name.to_string(),
            key_type: "ssh-ed25519".to_string(),
            public_key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI test".to_string(),
            private_key:
                "-----BEGIN OPENSSH PRIVATE KEY-----\nsecret\n-----END OPENSSH PRIVATE KEY-----"
                    .to_string(),
            passphrase: String::new(),
            notes: String::new(),
        }
    }

    fn ssh_host(name: &str) -> ItemPayload {
        ItemPayload::SshHost {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: name.to_string(),
            hostname: "10.0.0.5".to_string(),
            port: 2222,
            username: "deploy".to_string(),
            auth: SshAuth::Key {
                key_item_id: "key-1".to_string(),
            },
            host_keys: vec![SshHostKey {
                key_type: "ssh-ed25519".to_string(),
                fingerprint: "SHA256:abcdef".to_string(),
                added_at: "2026-01-01T00:00:00.000Z".to_string(),
            }],
            notes: String::new(),
        }
    }

    #[test]
    fn the_index_says_when_an_item_was_added_and_whether_it_makes_codes() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("Mail")).unwrap();
        let entry = |id: &str| {
            let entries = list_items(&conn, &session).unwrap();
            entries.into_iter().find(|entry| entry.id == id).unwrap()
        };
        let added = entry(&id);
        assert!(!added.has_totp);
        assert_eq!(added.urls, ["example.com"]);

        std::thread::sleep(std::time::Duration::from_millis(5));
        let mut with_code = login("Mail");
        if let ItemPayload::Login { totp, .. } = &mut with_code {
            *totp = "JBSWY3DPEHPK3PXP".to_string();
        }
        save_item(&conn, &session, Some(id.clone()), &with_code).unwrap();
        let edited = entry(&id);
        assert!(edited.has_totp);
        assert_eq!(edited.created_at, added.created_at);
        assert!(edited.updated_at > added.updated_at);
        let json = serde_json::to_string(&edited).unwrap();
        assert!(!json.contains("JBSWY3DPEHPK3PXP") && !json.contains("s3cret"));
    }

    #[test]
    fn ssh_key_roundtrips_and_stays_out_of_the_index_secrets() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let payload = ssh_key("prod");
        let id = save_item(&conn, &session, None, &payload).unwrap();

        assert_eq!(get_item(&conn, &session, &id).unwrap(), payload);

        let index = list_items(&conn, &session).unwrap();
        let entry = index.iter().find(|entry| entry.id == id).unwrap();
        assert_eq!(entry.item_type, "ssh_key");
        assert_eq!(entry.username, None);
        assert_eq!(entry.name, "prod");
    }

    #[test]
    fn ssh_host_roundtrips_with_auth_and_host_keys() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let payload = ssh_host("prod-web");
        let id = save_item(&conn, &session, None, &payload).unwrap();

        assert_eq!(get_item(&conn, &session, &id).unwrap(), payload);

        let index = list_items(&conn, &session).unwrap();
        let entry = index.iter().find(|entry| entry.id == id).unwrap();
        assert_eq!(entry.item_type, "ssh_host");
        assert_eq!(entry.username.as_deref(), Some("deploy"));
    }

    #[test]
    fn ssh_key_requires_key_material() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);

        let mut without_private = ssh_key("prod");
        if let ItemPayload::SshKey { private_key, .. } = &mut without_private {
            *private_key = "   ".to_string();
        }
        assert!(matches!(
            save_item(&conn, &session, None, &without_private),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn ssh_host_requires_hostname_and_auth_reference() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);

        let mut empty_host = ssh_host("prod-web");
        if let ItemPayload::SshHost { hostname, .. } = &mut empty_host {
            *hostname = String::new();
        }
        assert!(matches!(
            save_item(&conn, &session, None, &empty_host),
            Err(AppError::InvalidInput)
        ));

        let mut no_reference = ssh_host("prod-web");
        if let ItemPayload::SshHost { auth, .. } = &mut no_reference {
            *auth = SshAuth::Key {
                key_item_id: "  ".to_string(),
            };
        }
        assert!(matches!(
            save_item(&conn, &session, None, &no_reference),
            Err(AppError::InvalidInput)
        ));
    }

    fn store_raw(conn: &Connection, session: &VaultSession, id: &str, item_type: &str, json: &str) {
        let aad = crypto::item_aad(id, item_type, SCHEMA_VERSION);
        let envelope = crypto::encrypt(session.key().unwrap(), json.as_bytes(), &aad).unwrap();
        let now = storage::now(conn).unwrap();
        storage::upsert_item(
            conn,
            &ItemRecord {
                id: id.to_string(),
                item_type: item_type.to_string(),
                ciphertext: envelope.ciphertext,
                nonce: envelope.nonce,
                version: 1,
                deleted: false,
                dirty: false,
                synced_version: 1,
                created_at: now.clone(),
                updated_at: now,
            },
        )
        .unwrap();
    }

    #[test]
    fn payloads_written_before_favorites_and_folders_still_decode() {
        let login: ItemPayload = serde_json::from_str(
            r#"{"type":"login","schema_version":1,"name":"Old","username":"u","password":"p","urls":["a.com"],"notes":""}"#,
        )
        .unwrap();
        assert_eq!(login.meta(), &ItemMeta::default());

        let host: ItemPayload = serde_json::from_str(
            r#"{"type":"ssh_host","schema_version":1,"name":"h","hostname":"10.0.0.5","port":2222,"username":"deploy","auth":{"method":"key","key_item_id":"k"},"host_keys":[],"notes":""}"#,
        )
        .unwrap();
        assert_eq!(host.meta(), &ItemMeta::default());
        assert!(matches!(host, ItemPayload::SshHost { port: 2222, .. }));
    }

    #[test]
    fn organisation_data_is_stored_flat_next_to_the_name() {
        let mut payload = login("GitHub");
        payload.meta_mut().unwrap().favorite = true;
        payload.meta_mut().unwrap().folder_id = Some("folder-1".to_string());

        let value = serde_json::to_value(&payload).unwrap();
        assert_eq!(value["favorite"], true);
        assert_eq!(value["folder_id"], "folder-1");
        assert!(value.get("meta").is_none());

        let back: ItemPayload = serde_json::from_value(value).unwrap();
        assert_eq!(back, payload);
    }

    /// A real 1x1 PNG, as the browser extension stores a site's icon.
    const ICON: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    #[test]
    fn a_site_icon_set_by_the_extension_shows_in_the_list() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let mut with_icon = login("GitHub");
        with_icon.meta_mut().unwrap().icon = Some(ICON.to_string());
        let with_id = save_item(&conn, &session, None, &with_icon).unwrap();
        let without_id = save_item(&conn, &session, None, &login("Plain")).unwrap();

        let list = list_items(&conn, &session).unwrap();
        let icon_of = |id: &str| {
            list.iter()
                .find(|entry| entry.id == id)
                .unwrap()
                .icon
                .clone()
        };
        assert_eq!(icon_of(&with_id).as_deref(), Some(ICON));
        assert_eq!(icon_of(&without_id), None);
    }

    #[test]
    fn an_icon_that_is_not_a_small_png_is_refused() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        for bad in [
            "https://github.com/favicon.ico",
            "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        ] {
            let mut payload = login("GitHub");
            payload.meta_mut().unwrap().icon = Some(bad.to_string());
            assert!(matches!(
                save_item(&conn, &session, None, &payload),
                Err(AppError::InvalidInput)
            ));
        }
    }

    #[test]
    fn editing_a_login_in_the_editor_keeps_the_icon_the_extension_gave_it() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let mut original = login("GitHub");
        original.meta_mut().unwrap().icon = Some(ICON.to_string());
        let id = save_item(&conn, &session, None, &original).unwrap();

        // The editor knows nothing of icons: it sends the form back as it built it.
        let mut edited = login("GitHub (work)");
        edited.meta_mut().unwrap().favorite = true;
        save_edited_item(&conn, &session, Some(id.clone()), &edited).unwrap();

        let saved = get_item(&conn, &session, &id).unwrap();
        assert_eq!(saved.name(), "GitHub (work)");
        assert!(saved.meta().favorite);
        assert_eq!(saved.meta().icon.as_deref(), Some(ICON));
    }

    #[test]
    fn the_editor_cannot_set_or_swap_an_icon() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("Plain")).unwrap();

        let mut edited = login("Plain");
        edited.meta_mut().unwrap().icon = Some(ICON.to_string());
        save_edited_item(&conn, &session, Some(id.clone()), &edited).unwrap();
        assert_eq!(get_item(&conn, &session, &id).unwrap().meta().icon, None);

        let new_id = save_edited_item(&conn, &session, None, &edited).unwrap();
        assert_eq!(
            get_item(&conn, &session, &new_id).unwrap().meta().icon,
            None
        );
    }

    #[test]
    fn organisation_data_roundtrips_for_every_item_type() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let note = ItemPayload::Note {
            schema_version: SCHEMA_VERSION,
            name: "n".to_string(),
            content: "c".to_string(),
            meta: ItemMeta::default(),
        };
        for mut payload in [login("a"), note, ssh_key("k"), ssh_host("h")] {
            payload.meta_mut().unwrap().favorite = true;
            payload.meta_mut().unwrap().folder_id = Some("folder-1".to_string());
            let id = save_item(&conn, &session, None, &payload).unwrap();
            assert_eq!(get_item(&conn, &session, &id).unwrap(), payload);

            let entry = list_items(&conn, &session)
                .unwrap()
                .into_iter()
                .find(|entry| entry.id == id)
                .unwrap();
            assert!(entry.favorite);
            assert_eq!(entry.folder_id.as_deref(), Some("folder-1"));
        }
    }

    #[test]
    fn set_favorite_bumps_the_version_marks_dirty_and_keeps_the_secrets() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let sent = storage::get_item(&conn, &id).unwrap().unwrap();
        storage::mark_synced(&conn, &sent, 2, "2026-01-01T00:00:00.000Z").unwrap();

        set_favorite(&conn, &session, &id, true).unwrap();

        let record = storage::get_item(&conn, &id).unwrap().unwrap();
        assert_eq!(record.version, 3);
        assert_eq!(record.synced_version, 2);
        assert!(record.dirty);
        let fetched = get_item(&conn, &session, &id).unwrap();
        assert!(fetched.meta().favorite);
        assert_eq!(fetched.field("password"), Some("s3cret"));
        assert!(list_items(&conn, &session).unwrap()[0].favorite);

        set_favorite(&conn, &session, &id, false).unwrap();
        assert!(!get_item(&conn, &session, &id).unwrap().meta().favorite);
    }

    #[test]
    fn set_folder_moves_an_item_in_and_out_of_a_folder() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let folder = save_folder(&conn, &session, None, "Work").unwrap();

        set_folder(&conn, &session, &id, Some(folder.clone())).unwrap();
        let fetched = get_item(&conn, &session, &id).unwrap();
        assert_eq!(fetched.meta().folder_id.as_deref(), Some(folder.as_str()));
        assert_eq!(fetched.field("password"), Some("s3cret"));

        set_folder(&conn, &session, &id, None).unwrap();
        assert_eq!(
            get_item(&conn, &session, &id).unwrap().meta().folder_id,
            None
        );
    }

    #[test]
    fn organisation_commands_need_an_unlocked_vault_and_an_existing_item() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        assert!(matches!(
            set_favorite(&conn, &session, "missing", true),
            Err(AppError::ItemNotFound)
        ));

        let locked = VaultSession::default();
        assert!(matches!(
            set_favorite(&conn, &locked, "x", true),
            Err(AppError::Locked)
        ));
        assert!(matches!(
            set_folder(&conn, &locked, "x", None),
            Err(AppError::Locked)
        ));
    }

    #[test]
    fn list_items_skips_an_item_from_a_newer_app_but_keeps_the_rest() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        store_raw(
            &conn,
            &session,
            "future-1",
            "hologram",
            r#"{"type":"hologram","schema_version":1,"name":"From the future"}"#,
        );

        let index = list_items(&conn, &session).unwrap();
        assert_eq!(index.len(), 1);
        assert_eq!(index[0].id, id);
    }

    #[test]
    fn list_items_still_fails_on_a_tampered_record() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();

        let mut record = storage::get_item(&conn, &id).unwrap().unwrap();
        record.ciphertext[0] ^= 0xff;
        storage::upsert_item(&conn, &record).unwrap();

        assert!(matches!(
            list_items(&conn, &session),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn folders_are_saved_renamed_and_listed_by_name() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let work = save_folder(&conn, &session, None, "  work ").unwrap();
        save_folder(&conn, &session, None, "Banking").unwrap();
        save_folder(&conn, &session, None, "personal").unwrap();

        let names: Vec<String> = list_folders(&conn, &session)
            .unwrap()
            .into_iter()
            .map(|folder| folder.name)
            .collect();
        assert_eq!(names, ["Banking", "personal", "work"]);

        let version = storage::get_item(&conn, &work).unwrap().unwrap().version;
        let renamed = save_folder(&conn, &session, Some(work.clone()), "Work").unwrap();
        assert_eq!(renamed, work);
        assert_eq!(
            storage::get_item(&conn, &work).unwrap().unwrap().version,
            version + 1
        );
        assert!(list_folders(&conn, &session)
            .unwrap()
            .iter()
            .any(|folder| folder.id == work && folder.name == "Work"));
    }

    #[test]
    fn a_folder_needs_a_name_and_a_rename_needs_a_folder() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        assert!(matches!(
            save_folder(&conn, &session, None, "   "),
            Err(AppError::InvalidInput)
        ));

        // A login's id is not a folder, so it cannot be renamed as one.
        let login_id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        assert!(matches!(
            save_folder(&conn, &session, Some(login_id.clone()), "Oops"),
            Err(AppError::ItemNotFound)
        ));
        assert_eq!(
            get_item(&conn, &session, &login_id).unwrap().name(),
            "GitHub"
        );
    }

    #[test]
    fn folders_do_not_appear_in_the_item_list() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        save_folder(&conn, &session, None, "Work").unwrap();
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();

        let index = list_items(&conn, &session).unwrap();
        assert_eq!(index.len(), 1);
        assert_eq!(index[0].id, id);
    }

    #[test]
    fn deleting_a_folder_moves_its_items_to_no_folder() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let folder = save_folder(&conn, &session, None, "Work").unwrap();
        let other = save_folder(&conn, &session, None, "Home").unwrap();

        let inside = save_item(&conn, &session, None, &login("In work")).unwrap();
        let elsewhere = save_item(&conn, &session, None, &login("At home")).unwrap();
        let loose = save_item(&conn, &session, None, &login("Loose")).unwrap();
        set_folder(&conn, &session, &inside, Some(folder.clone())).unwrap();
        set_folder(&conn, &session, &elsewhere, Some(other.clone())).unwrap();
        let version = storage::get_item(&conn, &inside).unwrap().unwrap().version;
        let loose_version = storage::get_item(&conn, &loose).unwrap().unwrap().version;

        delete_folder(&conn, &session, &folder).unwrap();

        let moved = get_item(&conn, &session, &inside).unwrap();
        assert_eq!(moved.meta().folder_id, None);
        assert_eq!(moved.field("password"), Some("s3cret"));
        assert_eq!(
            storage::get_item(&conn, &inside).unwrap().unwrap().version,
            version + 1
        );
        assert_eq!(
            get_item(&conn, &session, &elsewhere)
                .unwrap()
                .meta()
                .folder_id
                .as_deref(),
            Some(other.as_str())
        );
        assert_eq!(
            storage::get_item(&conn, &loose).unwrap().unwrap().version,
            loose_version
        );

        let names: Vec<String> = list_folders(&conn, &session)
            .unwrap()
            .into_iter()
            .map(|folder| folder.name)
            .collect();
        assert_eq!(names, ["Home"]);
        assert!(storage::get_item(&conn, &folder).unwrap().unwrap().deleted);
    }

    #[test]
    fn a_failed_folder_delete_changes_nothing() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let folder = save_folder(&conn, &session, None, "Work").unwrap();
        let good = save_item(&conn, &session, None, &login("Good")).unwrap();
        let bad = save_item(&conn, &session, None, &login("Bad")).unwrap();
        set_folder(&conn, &session, &good, Some(folder.clone())).unwrap();
        set_folder(&conn, &session, &bad, Some(folder.clone())).unwrap();

        let mut record = storage::get_item(&conn, &bad).unwrap().unwrap();
        record.ciphertext[0] ^= 0xff;
        storage::upsert_item(&conn, &record).unwrap();

        assert!(delete_folder(&conn, &session, &folder).is_err());

        assert!(!storage::get_item(&conn, &folder).unwrap().unwrap().deleted);
        assert_eq!(
            get_item(&conn, &session, &good)
                .unwrap()
                .meta()
                .folder_id
                .as_deref(),
            Some(folder.as_str())
        );
    }

    #[test]
    fn folder_commands_reject_unknown_ids_and_locked_vaults() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let folder = save_folder(&conn, &session, None, "Work").unwrap();

        assert!(matches!(
            set_folder(&conn, &session, &id, Some("missing".to_string())),
            Err(AppError::ItemNotFound)
        ));
        assert!(matches!(
            delete_folder(&conn, &session, "missing"),
            Err(AppError::ItemNotFound)
        ));
        // A login is not a folder, and a folder is not a favorite.
        assert!(matches!(
            delete_folder(&conn, &session, &id),
            Err(AppError::ItemNotFound)
        ));
        assert!(matches!(
            set_favorite(&conn, &session, &folder, true),
            Err(AppError::InvalidInput)
        ));

        let locked = VaultSession::default();
        assert!(matches!(
            list_folders(&conn, &locked),
            Err(AppError::Locked)
        ));
        assert!(matches!(
            save_folder(&conn, &locked, None, "x"),
            Err(AppError::Locked)
        ));
        assert!(matches!(
            delete_folder(&conn, &locked, &folder),
            Err(AppError::Locked)
        ));
    }

    fn entry(source_id: Option<&str>, payload: ItemPayload) -> ImportEntry {
        ImportEntry {
            source_id: source_id.map(str::to_string),
            payload,
        }
    }

    fn folder_payload(name: &str) -> ItemPayload {
        ItemPayload::Folder {
            schema_version: SCHEMA_VERSION,
            name: name.to_string(),
        }
    }

    #[test]
    fn import_gives_items_new_ids_and_rewrites_their_references() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);

        let mut member = login("GitHub");
        member.meta_mut().unwrap().folder_id = Some("old-folder".to_string());
        let mut stray = login("Stray");
        stray.meta_mut().unwrap().folder_id = Some("not-in-the-import".to_string());
        let mut host = ssh_host("prod");
        if let ItemPayload::SshHost { auth, .. } = &mut host {
            *auth = SshAuth::Key {
                key_item_id: "old-key".to_string(),
            };
        }

        // The host and the member come before what they point at.
        import_items(
            &conn,
            &session,
            vec![
                entry(Some("old-host"), host),
                entry(None, stray),
                entry(Some("old-login"), member),
                entry(Some("old-key"), ssh_key("laptop")),
                entry(Some("old-folder"), folder_payload("Work")),
            ],
        )
        .unwrap();

        let folders = list_folders(&conn, &session).unwrap();
        assert_eq!(folders.len(), 1);
        let index = list_items(&conn, &session).unwrap();
        assert_eq!(index.len(), 4);
        let by_name = |name: &str| index.iter().find(|entry| entry.name == name).unwrap();

        assert_eq!(
            by_name("GitHub").folder_id.as_deref(),
            Some(folders[0].id.as_str())
        );
        // A folder that is not part of the import leaves the item with none.
        assert_eq!(by_name("Stray").folder_id, None);

        let restored = get_item(&conn, &session, &by_name("prod").id).unwrap();
        match restored {
            ItemPayload::SshHost {
                auth: SshAuth::Key { key_item_id },
                ..
            } => assert_eq!(key_item_id, by_name("laptop").id),
            other => panic!("expected an ssh host, got {other:?}"),
        }
    }

    #[test]
    fn import_is_all_or_nothing() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);

        let result = import_items(
            &conn,
            &session,
            vec![entry(None, login("Fine")), entry(None, login("   "))],
        );

        assert!(matches!(result, Err(AppError::InvalidInput)));
        assert!(list_items(&conn, &session).unwrap().is_empty());
        assert!(storage::list_items(&conn, true).unwrap().is_empty());
    }

    #[test]
    fn a_folder_payload_is_stored_as_its_own_type() {
        let value = serde_json::to_value(folder_payload("Work")).unwrap();
        assert_eq!(value["type"], "folder");
        assert_eq!(value["name"], "Work");
        assert!(value.get("favorite").is_none());
        assert_eq!(folder_payload("Work").meta(), &ItemMeta::default());
    }

    #[test]
    fn changing_the_stored_item_type_breaks_decryption() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &ssh_key("prod")).unwrap();

        let mut record = storage::get_item(&conn, &id).unwrap().unwrap();
        record.item_type = "login".to_string();
        storage::upsert_item(&conn, &record).unwrap();

        assert!(matches!(
            get_item(&conn, &session, &id),
            Err(AppError::Decryption)
        ));
    }

    fn card(name: &str) -> ItemPayload {
        ItemPayload::Card {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: name.to_string(),
            cardholder_name: "Alex Doe".to_string(),
            number: "4111111111111111".to_string(),
            exp_month: "09".to_string(),
            exp_year: "2030".to_string(),
            code: "123".to_string(),
            pin: "4321".to_string(),
            notes: "Travel card".to_string(),
        }
    }

    fn with_card<F: FnOnce(&mut ItemPayload)>(change: F) -> ItemPayload {
        let mut payload = card("Visa");
        change(&mut payload);
        payload
    }

    #[test]
    fn a_card_roundtrips_through_the_vault() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &card("Visa")).unwrap();

        assert_eq!(get_item(&conn, &session, &id).unwrap(), card("Visa"));
        let index = list_items(&conn, &session).unwrap();
        assert_eq!(index.len(), 1);
        assert_eq!(index[0].item_type, "card");
        assert_eq!(index[0].name, "Visa");
        assert_eq!(index[0].username, None);
    }

    #[test]
    fn a_card_is_stored_as_flat_json_of_its_own_type() {
        let mut payload = card("Visa");
        payload.meta_mut().unwrap().favorite = true;
        let value = serde_json::to_value(&payload).unwrap();
        assert_eq!(value["type"], "card");
        assert_eq!(value["number"], "4111111111111111");
        assert_eq!(value["exp_year"], "2030");
        assert_eq!(value["favorite"], true);
        assert!(value.get("meta").is_none());
    }

    #[test]
    fn a_card_with_only_a_name_is_valid_and_fields_default_to_empty() {
        let payload: ItemPayload =
            serde_json::from_str(r#"{"type":"card","name":"Blank"}"#).unwrap();
        assert!(payload.validate().is_ok());
        assert_eq!(payload.field("number"), Some(""));
        assert_eq!(payload.subtitle(), None);
    }

    #[test]
    fn saving_a_card_cleans_up_its_number_and_expiry() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let messy = with_card(|payload| {
            if let ItemPayload::Card {
                number,
                exp_month,
                exp_year,
                code,
                cardholder_name,
                ..
            } = payload
            {
                *number = "4111 1111-1111 1111".to_string();
                *exp_month = "9".to_string();
                *exp_year = "30".to_string();
                *code = " 123 ".to_string();
                *cardholder_name = "  Alex Doe ".to_string();
            }
        });

        let id = save_item(&conn, &session, None, &messy).unwrap();
        assert_eq!(get_item(&conn, &session, &id).unwrap(), card("Visa"));
    }

    #[test]
    fn a_card_with_a_bad_part_is_rejected_and_nothing_is_saved() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let bad = [
            with_card(|p| set_card_field(p, "number", "4111")),
            with_card(|p| set_card_field(p, "number", "4111x11111111111")),
            with_card(|p| set_card_field(p, "code", "12")),
            with_card(|p| set_card_field(p, "code", "12345")),
            with_card(|p| set_card_field(p, "pin", "123")),
            with_card(|p| set_card_field(p, "exp_month", "13")),
            with_card(|p| set_card_field(p, "exp_month", "00")),
            with_card(|p| set_card_field(p, "exp_year", "203")),
            with_card(|p| set_card_field(p, "name", "  ")),
        ];
        for payload in &bad {
            assert!(
                matches!(
                    save_item(&conn, &session, None, payload),
                    Err(AppError::InvalidInput)
                ),
                "{payload:?} should be rejected"
            );
        }
        assert!(storage::list_items(&conn, true).unwrap().is_empty());
    }

    fn set_card_field(payload: &mut ItemPayload, field: &str, value: &str) {
        let ItemPayload::Card {
            name,
            number,
            exp_month,
            exp_year,
            code,
            pin,
            ..
        } = payload
        else {
            panic!("not a card");
        };
        let target = match field {
            "name" => name,
            "number" => number,
            "exp_month" => exp_month,
            "exp_year" => exp_year,
            "code" => code,
            "pin" => pin,
            other => panic!("unknown field {other}"),
        };
        *target = value.to_string();
    }

    #[test]
    fn the_card_subtitle_never_shows_more_than_the_last_four_digits() {
        let subtitle = card("Visa").subtitle().unwrap();
        assert_eq!(subtitle, "Visa •••• 1111");
        assert!(!subtitle.contains("411111"));

        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        save_item(&conn, &session, None, &card("Visa")).unwrap();
        let listed = list_items(&conn, &session).unwrap();
        assert_eq!(listed[0].subtitle.as_deref(), Some("Visa •••• 1111"));
        let index_json = serde_json::to_string(&listed).unwrap();
        assert!(!index_json.contains("4111111111111111"));
        assert!(!index_json.contains("123"));
        assert!(!index_json.contains("4321"));
    }

    #[test]
    fn card_fields_can_be_copied_by_name() {
        let payload = card("Visa");
        assert_eq!(payload.field("number"), Some("4111111111111111"));
        assert_eq!(payload.field("code"), Some("123"));
        assert_eq!(payload.field("pin"), Some("4321"));
        assert_eq!(payload.field("cardholder_name"), Some("Alex Doe"));
        assert_eq!(payload.field("notes"), Some("Travel card"));
        assert_eq!(payload.field("password"), None);
    }

    #[test]
    fn saving_an_item_keeps_fields_a_newer_version_added() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let key = session.key().unwrap();
        let stored = storage::get_item(&conn, &id).unwrap().unwrap();
        let mut json: serde_json::Value =
            serde_json::from_slice(&decrypt_plaintext(key, &stored).unwrap()).unwrap();
        json["from_a_newer_app"] = "kept".into();
        write_item(
            &conn,
            key,
            id.clone(),
            "login",
            json.to_string().as_bytes(),
            Some(&stored),
        )
        .unwrap();

        // Every way an item is saved again: the editor, starring and filing it.
        save_edited_item(&conn, &session, Some(id.clone()), &login("GitHub work")).unwrap();
        set_favorite(&conn, &session, &id, true).unwrap();
        let folder = save_folder(&conn, &session, None, "Work").unwrap();
        set_folder(&conn, &session, &id, Some(folder)).unwrap();

        let stored = storage::get_item(&conn, &id).unwrap().unwrap();
        let json: serde_json::Value =
            serde_json::from_slice(&decrypt_plaintext(key, &stored).unwrap()).unwrap();
        assert_eq!(json["from_a_newer_app"], "kept");
        assert_eq!(json["name"], "GitHub work");
        assert_eq!(json["favorite"], true);
    }

    #[test]
    fn a_card_can_be_starred_filed_and_renamed() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &card("Visa")).unwrap();
        let folder = save_folder(&conn, &session, None, "Money").unwrap();

        set_favorite(&conn, &session, &id, true).unwrap();
        set_folder(&conn, &session, &id, Some(folder.clone())).unwrap();

        let stored = get_item(&conn, &session, &id).unwrap();
        assert!(stored.meta().favorite);
        assert_eq!(stored.meta().folder_id.as_deref(), Some(folder.as_str()));
    }

    #[test]
    fn card_secrets_are_not_in_the_stored_ciphertext() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &card("Visa")).unwrap();
        let record = storage::get_item(&conn, &id).unwrap().unwrap();
        let haystack = String::from_utf8_lossy(&record.ciphertext).to_string();
        assert!(!haystack.contains("4111111111111111"));
        assert!(!haystack.contains("Alex Doe"));
    }

    #[test]
    fn an_imported_card_is_cleaned_up_and_keeps_its_folder() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let mut payload = with_card(|p| set_card_field(p, "number", "4111 1111 1111 1111"));
        payload.meta_mut().unwrap().folder_id = Some("old-folder".to_string());

        import_items(
            &conn,
            &session,
            vec![
                entry(Some("old-folder"), folder_payload("Money")),
                entry(None, payload),
            ],
        )
        .unwrap();

        let index = list_items(&conn, &session).unwrap();
        assert_eq!(index.len(), 1);
        let stored = get_item(&conn, &session, &index[0].id).unwrap();
        assert_eq!(stored.field("number"), Some("4111111111111111"));
        let folders = list_folders(&conn, &session).unwrap();
        assert_eq!(index[0].folder_id.as_deref(), Some(folders[0].id.as_str()));
    }

    #[test]
    fn a_locked_vault_denies_cards() {
        let conn = storage::open_in_memory().unwrap();
        let locked = VaultSession::default();
        assert!(matches!(
            save_item(&conn, &locked, None, &card("Visa")),
            Err(AppError::Locked)
        ));
    }

    fn login_with_totp(name: &str, totp: &str) -> ItemPayload {
        let mut payload = login(name);
        if let ItemPayload::Login { totp: field, .. } = &mut payload {
            *field = totp.to_string();
        }
        payload
    }

    #[test]
    fn a_login_saved_before_one_time_codes_existed_still_decodes() {
        let payload: ItemPayload = serde_json::from_str(
            r#"{"type":"login","name":"Old","username":"u","password":"p","urls":[],"notes":""}"#,
        )
        .unwrap();
        assert!(matches!(&payload, ItemPayload::Login { totp, .. } if totp.is_empty()));
        assert!(payload.validate().is_ok());
    }

    #[test]
    fn the_one_time_secret_is_stored_flat_in_the_login() {
        let value = serde_json::to_value(login_with_totp("GitHub", "JBSWY3DPEHPK3PXP")).unwrap();
        assert_eq!(value["totp"], "JBSWY3DPEHPK3PXP");
        assert_eq!(value["type"], "login");
    }

    #[test]
    fn saving_a_login_cleans_up_its_one_time_secret() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let typed = login_with_totp("GitHub", "  jbsw y3dp-ehpk 3pxp== ");
        let id = save_item(&conn, &session, None, &typed).unwrap();

        match get_item(&conn, &session, &id).unwrap() {
            ItemPayload::Login { totp, .. } => assert_eq!(totp, "JBSWY3DPEHPK3PXP"),
            other => panic!("expected a login, got {other:?}"),
        }
    }

    #[test]
    fn a_login_with_an_unusable_one_time_secret_is_rejected_and_nothing_is_saved() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        for bad in [
            "not a secret!",
            "ABC",
            "otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP",
        ] {
            let result = save_item(&conn, &session, None, &login_with_totp("GitHub", bad));
            assert!(matches!(result, Err(AppError::InvalidTotp)), "{bad:?}");
        }
        assert!(storage::list_items(&conn, true).unwrap().is_empty());
    }

    #[test]
    fn item_totp_gives_the_code_and_never_the_secret() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(
            &conn,
            &session,
            None,
            &login_with_totp("GitHub", "JBSWY3DPEHPK3PXP"),
        )
        .unwrap();

        let code = item_totp(&conn, &session, &id).unwrap();
        assert_eq!(code.code.len(), 6);
        assert_eq!(code.period, 30);
        assert!((1..=30).contains(&code.remaining_secs));
        let json = serde_json::to_string(&code).unwrap();
        assert!(!json.contains("JBSWY3DPEHPK3PXP"));
    }

    #[test]
    fn item_totp_needs_a_login_that_has_a_secret() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let plain = save_item(&conn, &session, None, &login("Plain")).unwrap();
        let card_id = save_item(&conn, &session, None, &card("Visa")).unwrap();

        assert!(matches!(
            item_totp(&conn, &session, &plain),
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            item_totp(&conn, &session, &card_id),
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            item_totp(&conn, &session, "missing"),
            Err(AppError::ItemNotFound)
        ));
    }

    #[test]
    fn a_locked_vault_gives_no_codes() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(
            &conn,
            &session,
            None,
            &login_with_totp("GitHub", "JBSWY3DPEHPK3PXP"),
        )
        .unwrap();

        let locked = VaultSession::default();
        assert!(matches!(
            item_totp(&conn, &locked, &id),
            Err(AppError::Locked)
        ));
    }

    #[test]
    fn copying_totp_gives_the_current_code_and_other_fields_still_work() {
        let payload = login_with_totp("GitHub", "JBSWY3DPEHPK3PXP");
        let code = payload.copy_value("totp").unwrap();
        assert_eq!(code.len(), 6);
        assert!(code.bytes().all(|b| b.is_ascii_digit()));
        assert_ne!(code, "JBSWY3DPEHPK3PXP");

        assert_eq!(payload.copy_value("password").unwrap(), "s3cret");
        assert_eq!(payload.copy_value("username").unwrap(), "user@example.com");
        assert!(matches!(
            payload.copy_value("nothing"),
            Err(myvault_core::CoreError::InvalidInput)
        ));
    }

    #[test]
    fn copying_totp_fails_when_there_is_no_secret() {
        assert!(matches!(
            login("Plain").copy_value("totp"),
            Err(myvault_core::CoreError::InvalidInput)
        ));
        assert!(matches!(
            card("Visa").copy_value("totp"),
            Err(myvault_core::CoreError::InvalidInput)
        ));
        let blank = login_with_totp("Blank", "   ");
        assert!(matches!(
            blank.copy_value("totp"),
            Err(myvault_core::CoreError::InvalidInput)
        ));
    }

    fn login_with(password: &str) -> ItemPayload {
        let mut payload = login("GitHub");
        if let ItemPayload::Login { password: p, .. } = &mut payload {
            *p = password.to_string();
        }
        payload
    }

    #[test]
    fn a_damaged_note_does_not_stop_autofill() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let note = ItemPayload::Note {
            schema_version: SCHEMA_VERSION,
            name: "Note".into(),
            content: "body".into(),
            meta: ItemMeta::default(),
        };
        let note = save_item(&conn, &session, None, &note).unwrap();
        let mut record = storage::get_item(&conn, &note).unwrap().unwrap();
        record.ciphertext[0] ^= 1;
        storage::upsert_item(&conn, &record).unwrap();

        assert_eq!(list_logins(&conn, &session).unwrap().len(), 1);
        assert!(matches!(
            list_items(&conn, &session),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn a_changed_password_can_be_looked_up_and_cleared() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_edited_item(&conn, &session, None, &login_with("first-pw")).unwrap();
        for password in ["second-pw", "second-pw", "third-pw"] {
            let edited = login_with(password);
            save_edited_item(&conn, &session, Some(id.clone()), &edited).unwrap();
        }

        let dates = old_password_dates(&conn, &session, &id).unwrap();
        let old = |date| old_password(&conn, &session, &id, date);
        assert_eq!(dates.len(), 2);
        assert_eq!(old(dates[0]).unwrap(), "second-pw");
        assert_eq!(old(dates[1]).unwrap(), "first-pw");
        assert!(old(1).is_err());

        // What the page gets, and what the list holds, name no old password.
        let shown = item_for_display(&conn, &session, &id).unwrap();
        let shown = serde_json::to_string(&shown).unwrap();
        assert!(shown.contains("third-pw"));
        assert!(!shown.contains("first-pw") && !shown.contains("second-pw"));

        clear_old_passwords(&conn, &session, &id).unwrap();
        assert!(old_password_dates(&conn, &session, &id).unwrap().is_empty());
        let left = get_item(&conn, &session, &id).unwrap();
        assert_eq!(left.field("password"), Some("third-pw"));

        let mut locked = session;
        locked.lock();
        assert!(matches!(
            old_password(&conn, &locked, &id, dates[0]),
            Err(AppError::Locked)
        ));
    }

    #[test]
    fn an_editor_cannot_write_old_passwords_and_an_edit_leaves_the_trash() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let mut forged = login_with("first-pw");
        let meta = forged.meta_mut().unwrap();
        meta.trashed_at = Some(5);
        meta.password_history = vec![myvault_core::item::OldPassword {
            password: "made-up".into(),
            changed_at: 5,
        }];
        let id = save_edited_item(&conn, &session, None, &forged).unwrap();
        assert!(old_password_dates(&conn, &session, &id).unwrap().is_empty());
        assert_eq!(list_items(&conn, &session).unwrap().len(), 1);

        // Another device moved it to the trash while it was open in the editor here.
        crate::trash::put(&conn, &session, &id, 5).unwrap();
        assert!(list_items(&conn, &session).unwrap().is_empty());
        save_edited_item(&conn, &session, Some(id.clone()), &forged).unwrap();
        assert_eq!(list_items(&conn, &session).unwrap().len(), 1);
        assert!(old_password_dates(&conn, &session, &id).unwrap().is_empty());
    }

    fn ssh_host_at(username: &str, hostname: &str, port: u16) -> ItemPayload {
        let mut payload = ssh_host("prod");
        if let ItemPayload::SshHost {
            username: user,
            hostname: host,
            port: number,
            ..
        } = &mut payload
        {
            *user = username.to_string();
            *host = hostname.to_string();
            *number = port;
        }
        payload
    }

    #[test]
    fn an_ssh_host_copies_its_username_and_nothing_secret() {
        let host = ssh_host("prod");
        assert_eq!(host.field("username"), Some("deploy"));
        assert_eq!(host.copy_value("username").unwrap(), "deploy");
        // A host holds no password or key of its own, so there is nothing else to copy.
        for field in ["password", "private_key", "nope"] {
            assert!(matches!(
                host.copy_value(field),
                Err(myvault_core::CoreError::InvalidInput)
            ));
        }
    }

    #[test]
    fn an_ssh_host_copies_the_command_that_connects_to_it() {
        let command = ssh_host("prod").copy_value("connect_command").unwrap();
        assert_eq!(command, "ssh deploy@10.0.0.5 -p 2222");

        let default_port = ssh_host_at("deploy", "prod.example.com", 22);
        assert_eq!(
            default_port.copy_value("connect_command").unwrap(),
            "ssh deploy@prod.example.com"
        );
        let v6 = ssh_host_at("root", "fe80::1%en0", 22);
        assert_eq!(
            v6.copy_value("connect_command").unwrap(),
            "ssh root@fe80::1%en0"
        );
    }

    #[test]
    fn the_connect_command_is_safe_to_paste_into_a_shell() {
        let spaced = ssh_host_at("ops team", "host; rm -rf ~", 22);
        assert_eq!(
            spaced.copy_value("connect_command").unwrap(),
            "ssh 'ops team@host; rm -rf ~'"
        );
        let quoted = ssh_host_at("o'neil", "host", 22);
        assert_eq!(
            quoted.copy_value("connect_command").unwrap(),
            "ssh 'o'\\''neil@host'"
        );
        // `ssh -oProxyCommand=...@host` would run a command instead of connecting.
        let option = ssh_host_at("-oProxyCommand=x", "host", 22);
        assert!(matches!(
            option.copy_value("connect_command"),
            Err(myvault_core::CoreError::InvalidInput)
        ));
    }

    #[test]
    fn only_a_host_has_a_connect_command() {
        assert!(matches!(
            login("GitHub").copy_value("connect_command"),
            Err(myvault_core::CoreError::InvalidInput)
        ));
        assert!(matches!(
            card("Visa").copy_value("connect_command"),
            Err(myvault_core::CoreError::InvalidInput)
        ));
    }

    #[test]
    fn the_one_time_secret_is_not_in_the_item_index_or_the_ciphertext() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(
            &conn,
            &session,
            None,
            &login_with_totp("GitHub", "JBSWY3DPEHPK3PXP"),
        )
        .unwrap();

        let index = serde_json::to_string(&list_items(&conn, &session).unwrap()).unwrap();
        assert!(!index.contains("JBSWY3DPEHPK3PXP"));
        let record = storage::get_item(&conn, &id).unwrap().unwrap();
        let raw = String::from_utf8_lossy(&record.ciphertext).to_string();
        assert!(!raw.contains("JBSWY3DPEHPK3PXP"));
    }

    #[test]
    fn a_changed_password_opens_the_same_vault_and_the_old_one_no_longer_does() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let id = save_item(&conn, &session, None, &login("GitHub")).unwrap();
        let before = read_kdf_params(&conn).unwrap();
        let key_before = **session.vault_key().unwrap();

        let change = prepare_password_change(
            &conn,
            &session,
            b"correct horse battery staple",
            b"a brand new passphrase",
        )
        .unwrap();
        apply_password_change(&conn, &change).unwrap();

        let mut fresh = VaultSession::default();
        assert!(matches!(
            unlock(&conn, &mut fresh, b"correct horse battery staple"),
            Err(AppError::InvalidPassword)
        ));
        unlock(&conn, &mut fresh, b"a brand new passphrase").unwrap();
        // The Vault Key did not change, so every item still opens, unre-encrypted.
        assert_eq!(**fresh.vault_key().unwrap(), key_before);
        assert_eq!(get_item(&conn, &fresh, &id).unwrap().name(), "GitHub");
        // A new salt, so the new wrap does not share a key with the old one.
        assert_ne!(read_kdf_params(&conn).unwrap().salt, before.salt);
    }

    #[test]
    fn nothing_is_written_until_the_change_is_applied() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let params = read_kdf_params(&conn).unwrap();
        let wrapped = read_wrapped_vault_key(&conn).unwrap();

        let _change = prepare_password_change(
            &conn,
            &session,
            b"correct horse battery staple",
            b"a brand new passphrase",
        )
        .unwrap();

        assert_eq!(read_kdf_params(&conn).unwrap(), params);
        assert_eq!(read_wrapped_vault_key(&conn).unwrap(), wrapped);
        let mut fresh = VaultSession::default();
        unlock(&conn, &mut fresh, b"correct horse battery staple").unwrap();
    }

    #[test]
    fn the_wrong_current_password_is_refused() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let result = prepare_password_change(
            &conn,
            &session,
            b"not the password",
            b"a brand new passphrase",
        );
        assert!(matches!(result, Err(AppError::InvalidPassword)));
    }

    #[test]
    fn a_locked_vault_cannot_change_its_password() {
        let conn = storage::open_in_memory().unwrap();
        create(&conn, b"correct horse battery staple").unwrap();
        let locked = VaultSession::default();
        let result = prepare_password_change(
            &conn,
            &locked,
            b"correct horse battery staple",
            b"a brand new passphrase",
        );
        assert!(matches!(result, Err(AppError::Locked)));
    }

    #[test]
    fn a_new_password_that_is_too_short_or_unchanged_is_refused() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        for new in [&b"short"[..], b"", b"correct horse battery staple"] {
            let result =
                prepare_password_change(&conn, &session, b"correct horse battery staple", new);
            assert!(matches!(result, Err(AppError::InvalidInput)), "{new:?}");
        }
    }

    #[test]
    fn the_auth_keys_match_what_the_server_will_be_asked_to_check() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked_session(&conn);
        let old_params = read_kdf_params(&conn).unwrap();
        let change = prepare_password_change(
            &conn,
            &session,
            b"correct horse battery staple",
            b"a brand new passphrase",
        )
        .unwrap();

        let old_master =
            crypto::derive_master_key(b"correct horse battery staple", &old_params).unwrap();
        let new_master =
            crypto::derive_master_key(b"a brand new passphrase", &change.params).unwrap();
        assert_eq!(
            *change.current_auth_key,
            *crypto::derive_auth_key(&old_master).unwrap()
        );
        assert_eq!(
            *change.new_auth_key,
            *crypto::derive_auth_key(&new_master).unwrap()
        );
        assert_ne!(*change.current_auth_key, *change.new_auth_key);
    }
}
