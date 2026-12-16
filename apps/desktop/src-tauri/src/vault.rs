use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto::{self, Envelope, KdfParams, Key, SCHEMA_VERSION};
use crate::error::{AppError, Result};
use crate::storage::{self, ItemRecord};

pub const META_KDF_PARAMS: &str = "kdf_params";
pub const META_WRAPPED_VAULT_KEY: &str = "wrapped_vault_key";
const MIN_PASSWORD_LEN: usize = 8;

pub const ITEM_TYPE_LOGIN: &str = "login";
pub const ITEM_TYPE_NOTE: &str = "note";
pub const ITEM_TYPE_SSH_KEY: &str = "ssh_key";
pub const ITEM_TYPE_SSH_HOST: &str = "ssh_host";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "method", rename_all = "snake_case")]
pub enum SshAuth {
    Key { key_item_id: String },
    Password { login_item_id: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SshHostKey {
    pub key_type: String,
    pub fingerprint: String,
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ItemPayload {
    Login {
        #[serde(default = "default_schema_version")]
        schema_version: u32,
        name: String,
        username: String,
        password: String,
        urls: Vec<String>,
        notes: String,
    },
    Note {
        #[serde(default = "default_schema_version")]
        schema_version: u32,
        name: String,
        content: String,
    },
    SshKey {
        #[serde(default = "default_schema_version")]
        schema_version: u32,
        name: String,
        key_type: String,
        public_key: String,
        private_key: String,
        #[serde(default)]
        passphrase: String,
        #[serde(default)]
        notes: String,
    },
    SshHost {
        #[serde(default = "default_schema_version")]
        schema_version: u32,
        name: String,
        hostname: String,
        #[serde(default = "default_port")]
        port: u16,
        username: String,
        auth: SshAuth,
        #[serde(default)]
        host_keys: Vec<SshHostKey>,
        #[serde(default)]
        notes: String,
    },
}

fn default_schema_version() -> u32 {
    SCHEMA_VERSION
}

fn default_port() -> u16 {
    22
}

impl ItemPayload {
    pub fn type_str(&self) -> &'static str {
        match self {
            ItemPayload::Login { .. } => ITEM_TYPE_LOGIN,
            ItemPayload::Note { .. } => ITEM_TYPE_NOTE,
            ItemPayload::SshKey { .. } => ITEM_TYPE_SSH_KEY,
            ItemPayload::SshHost { .. } => ITEM_TYPE_SSH_HOST,
        }
    }

    pub fn name(&self) -> &str {
        match self {
            ItemPayload::Login { name, .. }
            | ItemPayload::Note { name, .. }
            | ItemPayload::SshKey { name, .. }
            | ItemPayload::SshHost { name, .. } => name,
        }
    }

    pub fn username(&self) -> Option<&str> {
        match self {
            ItemPayload::Login { username, .. } => Some(username),
            ItemPayload::SshHost { username, .. } => Some(username),
            _ => None,
        }
    }

    pub fn schema_version(&self) -> u32 {
        match self {
            ItemPayload::Login { schema_version, .. }
            | ItemPayload::Note { schema_version, .. }
            | ItemPayload::SshKey { schema_version, .. }
            | ItemPayload::SshHost { schema_version, .. } => *schema_version,
        }
    }

    pub fn field(&self, field: &str) -> Option<&str> {
        match (self, field) {
            (ItemPayload::Login { username, .. }, "username") => Some(username),
            (ItemPayload::Login { password, .. }, "password") => Some(password),
            (ItemPayload::Note { content, .. }, "content") => Some(content),
            (ItemPayload::SshKey { public_key, .. }, "public_key") => Some(public_key),
            _ => None,
        }
    }

    pub fn with_name_suffix(&self, suffix: &str) -> ItemPayload {
        let mut payload = self.clone();
        match &mut payload {
            ItemPayload::Login { name, .. }
            | ItemPayload::Note { name, .. }
            | ItemPayload::SshKey { name, .. }
            | ItemPayload::SshHost { name, .. } => {
                *name = format!("{name}{suffix}");
            }
        }
        payload
    }

    pub fn subtitle(&self) -> Option<String> {
        match self {
            ItemPayload::Login { username, .. } => {
                if username.trim().is_empty() {
                    None
                } else {
                    Some(username.clone())
                }
            }
            ItemPayload::Note { .. } => None,
            ItemPayload::SshKey { key_type, .. } => Some(format!("{key_type} key")),
            ItemPayload::SshHost {
                username,
                hostname,
                port,
                ..
            } => {
                if *port == 22 {
                    Some(format!("{username}@{hostname}"))
                } else {
                    Some(format!("{username}@{hostname}:{port}"))
                }
            }
        }
    }

    pub fn validate(&self) -> Result<()> {
        if self.name().trim().is_empty() {
            return Err(AppError::InvalidInput);
        }
        match self {
            ItemPayload::SshKey {
                key_type,
                public_key,
                private_key,
                ..
            } => {
                if key_type.trim().is_empty()
                    || public_key.trim().is_empty()
                    || private_key.trim().is_empty()
                {
                    return Err(AppError::InvalidInput);
                }
            }
            ItemPayload::SshHost {
                hostname,
                port,
                username,
                auth,
                ..
            } => {
                if hostname.trim().is_empty() || *port == 0 || username.trim().is_empty() {
                    return Err(AppError::InvalidInput);
                }
                let reference = match auth {
                    SshAuth::Key { key_item_id } => key_item_id,
                    SshAuth::Password { login_item_id } => login_item_id,
                };
                if reference.trim().is_empty() {
                    return Err(AppError::InvalidInput);
                }
            }
            _ => {}
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ItemIndexEntry {
    pub id: String,
    pub item_type: String,
    pub name: String,
    pub username: Option<String>,
    pub subtitle: Option<String>,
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
}

impl VaultSession {
    pub fn is_unlocked(&self) -> bool {
        self.unlocked.is_some()
    }

    pub fn lock(&mut self) {
        self.unlocked = None;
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

pub fn list_items(conn: &Connection, session: &VaultSession) -> Result<Vec<ItemIndexEntry>> {
    let key = session.key()?;
    let records = storage::list_items(conn, false)?;
    records
        .iter()
        .map(|record| index_entry(key, record))
        .collect()
}

pub fn get_item(conn: &Connection, session: &VaultSession, id: &str) -> Result<ItemPayload> {
    let key = session.key()?;
    let record = storage::get_item(conn, id)?
        .filter(|record| !record.deleted)
        .ok_or(AppError::ItemNotFound)?;
    decrypt_payload(key, &record)
}

pub fn save_item(
    conn: &Connection,
    session: &VaultSession,
    id: Option<String>,
    payload: &ItemPayload,
) -> Result<String> {
    let key = session.key()?;
    payload.validate()?;

    let (id, version, created_at, synced_version) = match id {
        Some(existing_id) => {
            let record = storage::get_item(conn, &existing_id)?.ok_or(AppError::ItemNotFound)?;
            (
                existing_id,
                record.version + 1,
                record.created_at,
                record.synced_version,
            )
        }
        None => (uuid::Uuid::new_v4().to_string(), 1, storage::now(conn)?, 0),
    };

    let item_type = payload.type_str();
    let aad = crypto::item_aad(&id, item_type, SCHEMA_VERSION);
    let plaintext = Zeroizing::new(serde_json::to_vec(payload)?);
    let envelope = crypto::encrypt(key, &plaintext, &aad)?;
    let now = storage::now(conn)?;

    let record = ItemRecord {
        id: id.clone(),
        item_type: item_type.to_string(),
        ciphertext: envelope.ciphertext,
        nonce: envelope.nonce,
        version,
        deleted: false,
        dirty: true,
        synced_version,
        created_at,
        updated_at: now,
    };
    storage::upsert_item(conn, &record)?;
    Ok(id)
}

pub fn delete_item(conn: &Connection, session: &VaultSession, id: &str) -> Result<()> {
    session.key()?;
    let record = storage::get_item(conn, id)?.ok_or(AppError::ItemNotFound)?;
    let mut tombstone = record.clone();
    tombstone.deleted = true;
    tombstone.version += 1;
    tombstone.dirty = true;
    tombstone.updated_at = storage::now(conn)?;
    storage::upsert_item(conn, &tombstone)?;
    Ok(())
}

fn index_entry(key: &Key, record: &ItemRecord) -> Result<ItemIndexEntry> {
    let payload = decrypt_payload(key, record)?;
    Ok(ItemIndexEntry {
        id: record.id.clone(),
        item_type: record.item_type.clone(),
        name: payload.name().to_string(),
        username: payload.username().map(str::to_string),
        subtitle: payload.subtitle(),
        updated_at: record.updated_at.clone(),
    })
}

fn decrypt_payload(key: &Key, record: &ItemRecord) -> Result<ItemPayload> {
    let aad = crypto::item_aad(&record.id, &record.item_type, SCHEMA_VERSION);
    let envelope = Envelope {
        nonce: record.nonce.clone(),
        ciphertext: record.ciphertext.clone(),
    };
    let plaintext = crypto::decrypt(key, &envelope, &aad)?;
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
        storage::mark_synced(&conn, &id, 3, "2026-01-01T00:00:00.000Z").unwrap();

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
}
