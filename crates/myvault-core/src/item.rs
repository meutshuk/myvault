//! Item payloads: what every vault item holds once decrypted, and the rules that keep
//! them well-formed. Shared by the desktop app and the browser extension.
//!
//! New fields are only ever added as `#[serde(default)]`, and `crypto::SCHEMA_VERSION`
//! is never bumped (it is bound into every item's AAD), so older payloads still decode.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::crypto::SCHEMA_VERSION;
use crate::error::{CoreError, Result};
use crate::{card, totp};

/// What an item remembers about a file it holds.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AttachmentRef {
    pub id: String,
    pub file_name: String,
    /// Size of the file itself, not of the encrypted blob.
    pub size: u64,
    #[serde(default)]
    pub mime: String,
}

pub const ITEM_TYPE_LOGIN: &str = "login";
pub const ITEM_TYPE_NOTE: &str = "note";
pub const ITEM_TYPE_SSH_KEY: &str = "ssh_key";
pub const ITEM_TYPE_SSH_HOST: &str = "ssh_host";
pub const ITEM_TYPE_FOLDER: &str = "folder";
pub const ITEM_TYPE_CARD: &str = "card";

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

/// The most a site icon may take, counting the whole `data:` URL. A 32x32 PNG is 1-3 KiB;
/// the limit keeps one item from carrying a large file into every list and every sync.
pub const MAX_ICON_LEN: usize = 12 * 1024;

const ICON_PREFIX: &str = "data:image/png;base64,";

/// The first bytes of any PNG (`\x89PNG\r\n\x1a\n`), in base64.
const PNG_SIGNATURE_B64: &str = "iVBORw0KGgo";

/// How many old passwords a login keeps.
pub const MAX_OLD_PASSWORDS: usize = 10;

/// A password a login used to have.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OldPassword {
    pub password: String,
    /// When it was replaced, in Unix seconds. No two in one login are the same, so this
    /// also names the entry.
    pub changed_at: u64,
}

/// Data every item carries besides its own fields: where it is filed, which files it
/// holds, a small picture of its site, whether it is in the trash and the passwords it
/// used to have. It is flattened into the payload JSON, so `favorite`, `folder_id` and the
/// rest sit next to `name`, and payloads written before these existed still decode (each
/// falls back to its default).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ItemMeta {
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub folder_id: Option<String>,
    /// The files attached to the item. Only the attachment commands change this.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<AttachmentRef>,
    /// A small picture of the site a login belongs to, as a `data:image/png;base64,` URL.
    /// The browser extension sets it from the page it saved the login on, so nobody else is
    /// asked for it. It is only for show: nothing matches or fills by it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// When the item went to the trash, in Unix seconds, or `None` for an item in use. It is
    /// this device's clock, so it is only for show: when a trashed item is due to go is
    /// worked out from the time the server stamped on it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trashed_at: Option<u64>,
    /// The passwords a login had before this one, newest first. Only saving a login here in
    /// the core adds to it; nothing an editor sends can. Always empty for other types.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub password_history: Vec<OldPassword>,
    /// The password check's warnings the person chose to ignore on this item, by the names
    /// in `audit`. The ones about the password itself go when the password changes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ignored_problems: Vec<String>,
}

/// The ignorable problems that are about the password itself, not the item.
pub const PASSWORD_PROBLEMS: [&str; 3] = ["leaked", "reused", "weak"];

/// Whether `icon` is a small PNG in a `data:` URL, and nothing else. The apps show it in an
/// `<img>`, so anything else (another type, SVG, a web address) is refused.
fn valid_icon(icon: &str) -> bool {
    icon.len() <= MAX_ICON_LEN
        && icon.strip_prefix(ICON_PREFIX).is_some_and(|data| {
            data.starts_with(PNG_SIGNATURE_B64)
                && data
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
        })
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
        /// The one-time code secret (base32) or `otpauth://` link; empty for none.
        #[serde(default)]
        totp: String,
        #[serde(flatten, default)]
        meta: ItemMeta,
    },
    Note {
        #[serde(default = "default_schema_version")]
        schema_version: u32,
        name: String,
        content: String,
        #[serde(flatten, default)]
        meta: ItemMeta,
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
        #[serde(flatten, default)]
        meta: ItemMeta,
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
        #[serde(flatten, default)]
        meta: ItemMeta,
    },
    /// A payment card. The number is kept as digits only and the expiry as a
    /// two digit month and a four digit year; `normalize` sees to that on save.
    Card {
        #[serde(default = "default_schema_version")]
        schema_version: u32,
        name: String,
        #[serde(default)]
        cardholder_name: String,
        #[serde(default)]
        number: String,
        #[serde(default)]
        exp_month: String,
        #[serde(default)]
        exp_year: String,
        #[serde(default)]
        code: String,
        #[serde(default)]
        pin: String,
        #[serde(default)]
        notes: String,
        #[serde(flatten, default)]
        meta: ItemMeta,
    },
    /// A folder that items are filed in. Items point at it with `folder_id`. It is
    /// not shown in the item list and has no favorite or folder of its own.
    Folder {
        #[serde(default = "default_schema_version")]
        schema_version: u32,
        name: String,
    },
}

/// What a folder-less item reports for its organisation data.
static NO_META: ItemMeta = ItemMeta {
    favorite: false,
    folder_id: None,
    attachments: Vec::new(),
    icon: None,
    trashed_at: None,
    password_history: Vec::new(),
    ignored_problems: Vec::new(),
};

fn default_schema_version() -> u32 {
    SCHEMA_VERSION
}

fn default_port() -> u16 {
    22
}

/// The `ssh` command that opens a saved host, to paste into a terminal. It never names a key
/// file: the key stays in the vault. A user name that `ssh` would read as an option is refused,
/// and anything a shell treats specially is quoted.
fn connect_command(username: &str, hostname: &str, port: u16) -> Result<String> {
    if username.starts_with('-') {
        return Err(CoreError::InvalidInput);
    }
    let target = shell_word(&format!("{username}@{hostname}"));
    Ok(if port == 22 {
        format!("ssh {target}")
    } else {
        format!("ssh {target} -p {port}")
    })
}

/// `text` as one shell word: left alone when it only has plain characters, else single-quoted.
fn shell_word(text: &str) -> String {
    let plain = text
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "@._:%+,-".contains(c));
    if plain {
        text.to_string()
    } else {
        format!("'{}'", text.replace('\'', "'\\''"))
    }
}

impl ItemPayload {
    pub fn type_str(&self) -> &'static str {
        match self {
            ItemPayload::Login { .. } => ITEM_TYPE_LOGIN,
            ItemPayload::Note { .. } => ITEM_TYPE_NOTE,
            ItemPayload::SshKey { .. } => ITEM_TYPE_SSH_KEY,
            ItemPayload::SshHost { .. } => ITEM_TYPE_SSH_HOST,
            ItemPayload::Card { .. } => ITEM_TYPE_CARD,
            ItemPayload::Folder { .. } => ITEM_TYPE_FOLDER,
        }
    }

    pub fn name(&self) -> &str {
        match self {
            ItemPayload::Login { name, .. }
            | ItemPayload::Note { name, .. }
            | ItemPayload::SshKey { name, .. }
            | ItemPayload::SshHost { name, .. }
            | ItemPayload::Card { name, .. }
            | ItemPayload::Folder { name, .. } => name,
        }
    }

    pub fn meta(&self) -> &ItemMeta {
        match self {
            ItemPayload::Login { meta, .. }
            | ItemPayload::Note { meta, .. }
            | ItemPayload::SshKey { meta, .. }
            | ItemPayload::SshHost { meta, .. }
            | ItemPayload::Card { meta, .. } => meta,
            ItemPayload::Folder { .. } => &NO_META,
        }
    }

    /// `None` for a folder, which cannot be a favorite or sit in another folder.
    pub fn meta_mut(&mut self) -> Option<&mut ItemMeta> {
        match self {
            ItemPayload::Login { meta, .. }
            | ItemPayload::Note { meta, .. }
            | ItemPayload::SshKey { meta, .. }
            | ItemPayload::SshHost { meta, .. }
            | ItemPayload::Card { meta, .. } => Some(meta),
            ItemPayload::Folder { .. } => None,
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
            | ItemPayload::SshHost { schema_version, .. }
            | ItemPayload::Card { schema_version, .. }
            | ItemPayload::Folder { schema_version, .. } => *schema_version,
        }
    }

    pub fn field(&self, field: &str) -> Option<&str> {
        match (self, field) {
            (ItemPayload::Login { username, .. }, "username") => Some(username),
            (ItemPayload::SshHost { username, .. }, "username") => Some(username),
            (ItemPayload::Login { password, .. }, "password") => Some(password),
            (ItemPayload::Note { content, .. }, "content") => Some(content),
            (ItemPayload::SshKey { public_key, .. }, "public_key") => Some(public_key),
            (ItemPayload::Card { number, .. }, "number") => Some(number),
            (ItemPayload::Card { code, .. }, "code") => Some(code),
            (ItemPayload::Card { pin, .. }, "pin") => Some(pin),
            (
                ItemPayload::Card {
                    cardholder_name, ..
                },
                "cardholder_name",
            ) => Some(cardholder_name),
            (
                ItemPayload::Login { notes, .. }
                | ItemPayload::Card { notes, .. }
                | ItemPayload::SshKey { notes, .. }
                | ItemPayload::SshHost { notes, .. },
                "notes",
            ) => Some(notes),
            _ => None,
        }
    }

    /// The text to put on the clipboard for a field. `totp` is the code for right now.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn copy_value(&self, field: &str) -> Result<String> {
        if field == "totp" {
            return match self {
                ItemPayload::Login { totp, .. } if !totp.trim().is_empty() => {
                    Ok(totp::current_code(totp)?.code)
                }
                _ => Err(CoreError::InvalidInput),
            };
        }
        if field == "connect_command" {
            return match self {
                ItemPayload::SshHost {
                    username,
                    hostname,
                    port,
                    ..
                } => connect_command(username, hostname, *port),
                _ => Err(CoreError::InvalidInput),
            };
        }
        self.field(field)
            .map(str::to_string)
            .ok_or(CoreError::InvalidInput)
    }

    /// Like `copy_value`, with the time given: the code for `unix_time`.
    pub fn copy_value_at(&self, field: &str, unix_time: u64) -> Result<String> {
        if field == "totp" {
            return match self {
                ItemPayload::Login { totp, .. } if !totp.trim().is_empty() => {
                    Ok(totp::code_at(totp, unix_time)?.code)
                }
                _ => Err(CoreError::InvalidInput),
            };
        }
        self.field(field)
            .map(str::to_string)
            .ok_or(CoreError::InvalidInput)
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
            ItemPayload::Note { .. } | ItemPayload::Folder { .. } => None,
            ItemPayload::Card { number, .. } => card::subtitle(number),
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

    /// Puts values in the form they are stored in. Card numbers lose their spaces and
    /// dashes, and a short month or year is filled out. Run before `validate`.
    pub fn normalize(&mut self) {
        if let ItemPayload::Login { totp, .. } = self {
            *totp = totp::normalize(totp);
        }
        if let Some(meta) = self.meta_mut() {
            meta.icon = meta
                .icon
                .take()
                .map(|icon| icon.trim().to_string())
                .filter(|icon| !icon.is_empty());
        }
        if let ItemPayload::Card {
            cardholder_name,
            number,
            exp_month,
            exp_year,
            code,
            pin,
            ..
        } = self
        {
            *cardholder_name = cardholder_name.trim().to_string();
            *number = card::normalize_number(number);
            *exp_month = card::normalize_month(exp_month);
            *exp_year = card::normalize_year(exp_year);
            *code = code.trim().to_string();
            *pin = pin.trim().to_string();
        }
    }

    pub fn validate(&self) -> Result<()> {
        if self.name().trim().is_empty() {
            return Err(CoreError::InvalidInput);
        }
        if self
            .meta()
            .icon
            .as_deref()
            .is_some_and(|icon| !valid_icon(icon))
        {
            return Err(CoreError::InvalidInput);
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
                    return Err(CoreError::InvalidInput);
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
                    return Err(CoreError::InvalidInput);
                }
                let reference = match auth {
                    SshAuth::Key { key_item_id } => key_item_id,
                    SshAuth::Password { login_item_id } => login_item_id,
                };
                if reference.trim().is_empty() {
                    return Err(CoreError::InvalidInput);
                }
            }
            ItemPayload::Login { totp, .. } => totp::validate(totp)?,
            ItemPayload::Card {
                number,
                exp_month,
                exp_year,
                code,
                pin,
                ..
            } => {
                let valid = card::valid_number(number)
                    && card::valid_month(exp_month)
                    && card::valid_year(exp_year)
                    && card::valid_code(code)
                    && card::valid_pin(pin);
                if !valid {
                    return Err(CoreError::InvalidInput);
                }
            }
            _ => {}
        }
        Ok(())
    }
}

const TRASHED_AT: &str = "trashed_at";
const PASSWORD_HISTORY: &str = "password_history";
const IGNORED_PROBLEMS: &str = "ignored_problems";

/// Keys an edit may never change: what kind of item it is, its payload version, the files it
/// holds (only the attachment commands on desktop touch those), whether it is in the trash,
/// its old passwords and its ignored warnings.
const PROTECTED_KEYS: [&str; 6] = [
    "type",
    "schema_version",
    "attachments",
    TRASHED_AT,
    PASSWORD_HISTORY,
    IGNORED_PROBLEMS,
];

/// Keys that hold secrets which must never be shown by a client that cannot keep them
/// in its own memory: they stay in the encrypted payload and are removed from views.
const SECRET_KEYS_SSH_KEY: [&str; 2] = ["private_key", "passphrase"];

fn parse_object(plaintext: &[u8]) -> Result<Map<String, Value>> {
    serde_json::from_slice(plaintext).map_err(|_| CoreError::InvalidInput)
}

fn write_object(object: Map<String, Value>) -> Result<Vec<u8>> {
    serde_json::to_vec(&Value::Object(object)).map_err(|_| CoreError::Internal)
}

/// Carries the old passwords of the `stored` login over to the one replacing it, and adds
/// the password it had if that has changed. The list in `saved` does not count. A new
/// password also brings back the warnings that were ignored for the old one.
fn note_password_change(stored: &ItemPayload, saved: &mut ItemPayload, now: u64) {
    let mut history = Vec::new();
    let mut changed = false;
    if let (ItemPayload::Login { password: old, .. }, ItemPayload::Login { password: new, .. }) =
        (stored, &*saved)
    {
        changed = old != new;
        history.clone_from(&stored.meta().password_history);
        if !old.is_empty() && changed {
            let newest = history.iter().map(|entry| entry.changed_at).max();
            history.retain(|entry| entry.password != *old);
            history.insert(
                0,
                OldPassword {
                    password: old.clone(),
                    changed_at: newest.map_or(now, |newest| now.max(newest.saturating_add(1))),
                },
            );
            history.truncate(MAX_OLD_PASSWORDS);
        }
    }
    if let Some(meta) = saved.meta_mut() {
        meta.password_history = history;
        if changed {
            meta.ignored_problems
                .retain(|problem| !PASSWORD_PROBLEMS.contains(&problem.as_str()));
        }
    }
}

/// Makes the plaintext of a new item from the fields a client gives. The fields are read
/// as an `ItemPayload` (so desktop and extension write the same shape), cleaned up and
/// checked, then written out. A new item has no files, no old passwords, no ignored warnings
/// and is not in the trash, whatever the fields say.
pub fn new_item_json(fields: &Value) -> Result<(&'static str, Vec<u8>)> {
    let mut object = fields.as_object().cloned().ok_or(CoreError::InvalidInput)?;
    for key in [
        "attachments",
        TRASHED_AT,
        PASSWORD_HISTORY,
        IGNORED_PROBLEMS,
    ] {
        object.remove(key);
    }
    let mut payload: ItemPayload =
        serde_json::from_value(Value::Object(object)).map_err(|_| CoreError::InvalidInput)?;
    payload.normalize();
    payload.validate()?;
    let bytes = serde_json::to_vec(&payload).map_err(|_| CoreError::Internal)?;
    Ok((payload.type_str(), bytes))
}

/// Applies an edit to the plaintext of an existing item and returns the new plaintext.
///
/// The edit is a set of fields to replace. Everything else in the stored JSON stays as it
/// was, including fields this version does not know about (a newer desktop app may have
/// added some), so editing here can never drop them. The item's type, payload version
/// and attachments cannot be changed. The result must still be a valid item.
///
/// A login's replaced password goes to its history, dated `now` (Unix seconds). Editing an
/// item that has gone to the trash meanwhile brings it back.
pub fn patch_item_json(current: &[u8], edit: &Value, now: u64) -> Result<Vec<u8>> {
    let edit = edit.as_object().ok_or(CoreError::InvalidInput)?;
    if edit
        .keys()
        .any(|key| PROTECTED_KEYS.contains(&key.as_str()))
    {
        return Err(CoreError::InvalidInput);
    }
    let mut merged = parse_object(current)?;
    let stored: ItemPayload =
        serde_json::from_slice(current).map_err(|_| CoreError::InvalidInput)?;
    for (key, value) in edit {
        merged.insert(key.clone(), value.clone());
    }

    // Read it as a typed item to clean the values up and check them, then copy the cleaned
    // values for the edited keys back, leaving every other key exactly as stored.
    let mut payload: ItemPayload = serde_json::from_value(Value::Object(merged.clone()))
        .map_err(|_| CoreError::InvalidInput)?;
    payload.normalize();
    payload.validate()?;
    note_password_change(&stored, &mut payload, now);
    let Value::Object(mut cleaned) =
        serde_json::to_value(&payload).map_err(|_| CoreError::Internal)?
    else {
        return Err(CoreError::Internal);
    };
    for key in edit.keys() {
        if let Some(value) = cleaned.get(key) {
            merged.insert(key.clone(), value.clone());
        }
    }
    merged.remove(TRASHED_AT);
    for key in [PASSWORD_HISTORY, IGNORED_PROBLEMS] {
        match cleaned.remove(key) {
            Some(value) => merged.insert(key.into(), value),
            None => merged.remove(key),
        };
    }
    write_object(merged)
}

/// The plaintext of a stored item saved again as `payload`.
///
/// `payload` replaces every field this version knows, so a field it leaves out is cleared.
/// The stored fields it does not know (a newer app may have added some) stay as they were:
/// a typed payload has nowhere to put them, so without this every save would drop them.
/// Old passwords are always the stored ones, plus the one this save replaces (dated `now`,
/// in Unix seconds).
pub fn resave_item_json(current: &[u8], payload: &ItemPayload, now: u64) -> Result<Vec<u8>> {
    let stored = parse_object(current)?;
    // What this version would have written for the stored item: anything else is unknown.
    let typed: ItemPayload =
        serde_json::from_slice(current).map_err(|_| CoreError::InvalidInput)?;
    let known = serde_json::to_value(&typed).map_err(|_| CoreError::Internal)?;
    let mut payload = payload.clone();
    note_password_change(&typed, &mut payload, now);
    let Value::Object(mut saved) =
        serde_json::to_value(&payload).map_err(|_| CoreError::Internal)?
    else {
        return Err(CoreError::Internal);
    };
    if typed.type_str() == payload.type_str() {
        for (key, value) in stored {
            if known.get(&key).is_none() {
                saved.entry(key).or_insert(value);
            }
        }
    }
    write_object(saved)
}

/// The plaintext of an item moved to the trash at `now` (Unix seconds). One that is there
/// already keeps its date. A folder cannot go to the trash.
pub fn trash_item_json(current: &[u8], now: u64) -> Result<Vec<u8>> {
    let mut object = parse_object(current)?;
    if object.get("type").and_then(Value::as_str) == Some(ITEM_TYPE_FOLDER) {
        return Err(CoreError::InvalidInput);
    }
    if !in_trash(&object) {
        object.insert(TRASHED_AT.into(), Value::from(now));
    }
    write_object(object)
}

/// The plaintext of an item taken back out of the trash.
pub fn restore_item_json(current: &[u8]) -> Result<Vec<u8>> {
    let mut object = parse_object(current)?;
    object.remove(TRASHED_AT);
    write_object(object)
}

/// The plaintext of a login with its old passwords forgotten.
pub fn clear_old_passwords_json(current: &[u8]) -> Result<Vec<u8>> {
    let mut object = parse_object(current)?;
    object.remove(PASSWORD_HISTORY);
    write_object(object)
}

fn in_trash(object: &Map<String, Value>) -> bool {
    object.get(TRASHED_AT).is_some_and(|value| !value.is_null())
}

/// Whether an item is in the trash. Read from the JSON, so it also answers for an item of a
/// type this version does not know.
pub fn is_trashed(plaintext: &[u8]) -> Result<bool> {
    Ok(in_trash(&parse_object(plaintext)?))
}

/// The old password that was replaced at `changed_at`.
pub fn old_password(plaintext: &[u8], changed_at: u64) -> Result<String> {
    let payload: ItemPayload =
        serde_json::from_slice(plaintext).map_err(|_| CoreError::InvalidInput)?;
    payload
        .meta()
        .password_history
        .iter()
        .find(|entry| entry.changed_at == changed_at)
        .map(|entry| entry.password.clone())
        .ok_or(CoreError::InvalidInput)
}

/// The plaintext of a copy of an item, for a sync conflict: the same fields with `suffix`
/// added to the name. Every field is kept, including ones this version does not know.
pub fn copy_item_json(current: &[u8], suffix: &str) -> Result<Vec<u8>> {
    let mut object = parse_object(current)?;
    let name = object
        .get("name")
        .and_then(Value::as_str)
        .ok_or(CoreError::InvalidInput)?
        .to_string();
    object.insert("name".into(), Value::String(format!("{name}{suffix}")));
    let value = Value::Object(object);
    // Still has to be a well-formed item.
    serde_json::from_value::<ItemPayload>(value.clone()).map_err(|_| CoreError::InvalidInput)?;
    serde_json::to_vec(&value).map_err(|_| CoreError::Internal)
}

/// The item as a client may show it in detail: all its fields, except SSH private keys and
/// passphrases, which are removed (only the desktop app ever uses those), and a login's old
/// passwords, of which only the dates are left (`old_password` returns one at a time).
pub fn redacted_view(plaintext: &[u8]) -> Result<Value> {
    let mut object = parse_object(plaintext)?;
    if let Some(history) = object.remove(PASSWORD_HISTORY) {
        let dates = history
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|entry| entry.get("changed_at")?.as_u64())
            .map(|changed_at| json!({ "changed_at": changed_at }))
            .collect();
        object.insert(PASSWORD_HISTORY.into(), Value::Array(dates));
    }
    if object.get("type").and_then(Value::as_str) == Some(ITEM_TYPE_SSH_KEY) {
        for key in SECRET_KEYS_SSH_KEY {
            object.remove(key);
        }
        object.insert("redacted".into(), Value::Bool(true));
    }
    Ok(Value::Object(object))
}

/// What a list row needs, and nothing secret: no passwords, card numbers (only the
/// last four, in `subtitle`), codes, notes or SSH keys.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ListEntry {
    pub item_type: String,
    pub name: String,
    pub subtitle: Option<String>,
    pub username: Option<String>,
    pub urls: Vec<String>,
    pub favorite: bool,
    pub folder_id: Option<String>,
    pub has_totp: bool,
    /// A card's expiry as `MM/YY`, for the row's second line.
    pub expiry: Option<String>,
    /// The site's small picture (a `data:` URL), if the login has one. Not a secret.
    pub icon: Option<String>,
    /// When it went to the trash. A client must leave these out of everything but its trash.
    pub trashed_at: Option<u64>,
}

pub fn list_entry(plaintext: &[u8]) -> Result<ListEntry> {
    let payload: ItemPayload =
        serde_json::from_slice(plaintext).map_err(|_| CoreError::InvalidInput)?;
    let (urls, has_totp, expiry) = match &payload {
        ItemPayload::Login { urls, totp, .. } => (urls.clone(), !totp.trim().is_empty(), None),
        ItemPayload::Card {
            exp_month,
            exp_year,
            ..
        } if !exp_month.is_empty() && exp_year.len() == 4 => (
            Vec::new(),
            false,
            Some(format!("{exp_month}/{}", &exp_year[2..])),
        ),
        _ => (Vec::new(), false, None),
    };
    Ok(ListEntry {
        item_type: payload.type_str().to_string(),
        name: payload.name().to_string(),
        subtitle: payload.subtitle(),
        username: payload.username().map(str::to_string),
        urls,
        favorite: payload.meta().favorite,
        folder_id: payload.meta().folder_id.clone(),
        has_totp,
        expiry,
        icon: payload.meta().icon.clone(),
        trashed_at: payload.meta().trashed_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;

    fn login_json() -> Vec<u8> {
        serde_json::to_vec(&json!({
            "type": "login", "schema_version": 1, "name": "AWS", "username": "ops",
            "password": "old-pass", "urls": ["https://aws.amazon.com"], "notes": "n",
            "totp": "JBSWY3DPEHPK3PXP", "favorite": true, "folder_id": "f-1",
            "attachments": [{"id": "a1", "file_name": "x.txt", "size": 3, "mime": ""}],
            "from_a_newer_app": {"keep": [1, 2, 3]}
        }))
        .unwrap()
    }

    #[test]
    fn a_patch_changes_only_the_edited_fields() {
        let patched =
            patch_item_json(&login_json(), &json!({"password": "new-pass"}), NOW).unwrap();
        let value: Value = serde_json::from_slice(&patched).unwrap();
        assert_eq!(value["password"], "new-pass");
        assert_eq!(value["username"], "ops");
        assert_eq!(value["totp"], "JBSWY3DPEHPK3PXP");
        assert_eq!(value["favorite"], true);
        assert_eq!(value["folder_id"], "f-1");
        assert_eq!(value["attachments"][0]["id"], "a1");
        // A field this version has never heard of is kept as it was.
        assert_eq!(value["from_a_newer_app"], json!({"keep": [1, 2, 3]}));
    }

    #[test]
    fn a_patch_cannot_change_the_type_version_or_attachments() {
        for edit in [
            json!({"type": "note"}),
            json!({"schema_version": 2}),
            json!({"attachments": []}),
        ] {
            assert_eq!(
                patch_item_json(&login_json(), &edit, NOW),
                Err(CoreError::InvalidInput)
            );
        }
        assert_eq!(
            patch_item_json(&login_json(), &json!("password"), NOW),
            Err(CoreError::InvalidInput)
        );
    }

    #[test]
    fn a_patch_that_would_break_the_item_is_refused() {
        assert_eq!(
            patch_item_json(&login_json(), &json!({"name": "  "}), NOW),
            Err(CoreError::InvalidInput)
        );
        assert_eq!(
            patch_item_json(&login_json(), &json!({"totp": "not base32 !!"}), NOW),
            Err(CoreError::InvalidTotp)
        );
        assert_eq!(
            patch_item_json(&login_json(), &json!({"password": 5}), NOW),
            Err(CoreError::InvalidInput)
        );
    }

    #[test]
    fn a_patch_stores_cleaned_values_for_the_fields_it_edits() {
        let patched =
            patch_item_json(&login_json(), &json!({"totp": "jbsw y3dp-ehpk 3pxp"}), NOW).unwrap();
        let value: Value = serde_json::from_slice(&patched).unwrap();
        assert_eq!(value["totp"], "JBSWY3DPEHPK3PXP");
    }

    #[test]
    fn a_new_item_is_checked_and_cannot_carry_attachments() {
        let (kind, bytes) = new_item_json(&json!({
            "type": "card", "name": "Visa", "number": "4111 1111 1111 1111",
            "exp_month": "7", "exp_year": "27", "code": "123",
            "attachments": [{"id": "x", "file_name": "f", "size": 1, "mime": ""}]
        }))
        .unwrap();
        assert_eq!(kind, "card");
        let value: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(value["number"], "4111111111111111");
        assert_eq!(value["exp_month"], "07");
        assert_eq!(value["exp_year"], "2027");
        assert!(value.get("attachments").is_none());

        assert!(new_item_json(&json!({"type": "login", "name": "", "username": "", "password": "", "urls": [], "notes": ""})).is_err());
        assert!(new_item_json(&json!({"type": "unknown"})).is_err());
    }

    #[test]
    fn saving_again_keeps_unknown_fields_and_clears_known_ones() {
        let mut payload: ItemPayload = serde_json::from_slice(&login_json()).unwrap();
        if let ItemPayload::Login { password, meta, .. } = &mut payload {
            *password = "new-pass".into();
            meta.attachments.clear();
            meta.folder_id = None;
        }
        let saved = resave_item_json(&login_json(), &payload, NOW).unwrap();
        let value: Value = serde_json::from_slice(&saved).unwrap();
        assert_eq!(value["password"], "new-pass");
        assert_eq!(value["from_a_newer_app"], json!({"keep": [1, 2, 3]}));
        assert_eq!(value["folder_id"], Value::Null);
        assert!(
            value.get("attachments").is_none(),
            "removed files stay gone"
        );
        payload.meta_mut().unwrap().password_history = vec![OldPassword {
            password: "old-pass".into(),
            changed_at: NOW,
        }];
        assert_eq!(
            serde_json::from_slice::<ItemPayload>(&saved).unwrap(),
            payload
        );
    }

    #[test]
    fn saving_again_as_another_type_brings_nothing_along() {
        let note: ItemPayload = serde_json::from_value(json!({
            "type": "note", "schema_version": 1, "name": "N", "content": "c"
        }))
        .unwrap();
        let saved = resave_item_json(&login_json(), &note, NOW).unwrap();
        let value: Value = serde_json::from_slice(&saved).unwrap();
        assert!(value.get("password").is_none());
        assert!(value.get("from_a_newer_app").is_none());
        assert!(resave_item_json(b"not json", &note, NOW).is_err());
    }

    #[test]
    fn a_new_password_brings_back_the_warnings_ignored_for_the_old_one() {
        let ignored = |plain: &[u8]| {
            let payload: ItemPayload = serde_json::from_slice(plain).unwrap();
            payload.meta().ignored_problems.clone()
        };
        let mut stored: Value = serde_json::from_slice(&login_json()).unwrap();
        stored["ignored_problems"] = json!(["weak", "http", "reused", "leaked", "code"]);
        let stored = serde_json::to_vec(&stored).unwrap();

        let renamed = patch_item_json(&stored, &json!({"name": "Amazon"}), NOW).unwrap();
        assert_eq!(ignored(&renamed).len(), 5);
        let changed = patch_item_json(&stored, &json!({"password": "new"}), NOW).unwrap();
        assert_eq!(ignored(&changed), ["http", "code"]);

        let mut payload: ItemPayload = serde_json::from_slice(&stored).unwrap();
        let same = resave_item_json(&stored, &payload, NOW).unwrap();
        assert_eq!(ignored(&same).len(), 5);
        if let ItemPayload::Login { password, .. } = &mut payload {
            *password = "new".into();
        }
        let changed = resave_item_json(&stored, &payload, NOW).unwrap();
        assert_eq!(ignored(&changed), ["http", "code"]);
    }

    #[test]
    fn ignored_warnings_are_not_part_of_an_edit() {
        let edit = json!({"ignored_problems": ["leaked"]});
        assert!(patch_item_json(&login_json(), &edit, NOW).is_err());
        let (_, plain) =
            new_item_json(&login_fields(json!({"ignored_problems": ["leaked"]}))).unwrap();
        assert!(!String::from_utf8(plain).unwrap().contains("ignored"));
    }

    #[test]
    fn a_copy_gets_the_suffix_and_keeps_every_other_field() {
        let copy = copy_item_json(&login_json(), " (conflict copy)").unwrap();
        let value: Value = serde_json::from_slice(&copy).unwrap();
        assert_eq!(value["name"], "AWS (conflict copy)");
        assert_eq!(value["password"], "old-pass");
        assert_eq!(value["from_a_newer_app"], json!({"keep": [1, 2, 3]}));
        assert!(copy_item_json(b"not json", "x").is_err());
        assert!(copy_item_json(br#"{"type":"login"}"#, "x").is_err());
    }

    #[test]
    fn ssh_secrets_are_removed_from_the_view() {
        let ssh = serde_json::to_vec(&json!({
            "type": "ssh_key", "name": "deploy", "key_type": "ed25519",
            "public_key": "ssh-ed25519 AAAA", "private_key": "-----BEGIN-----",
            "passphrase": "hunter2", "notes": ""
        }))
        .unwrap();
        let view = redacted_view(&ssh).unwrap();
        assert!(view.get("private_key").is_none());
        assert!(view.get("passphrase").is_none());
        assert_eq!(view["public_key"], "ssh-ed25519 AAAA");
        assert_eq!(view["redacted"], true);
        let text = view.to_string();
        assert!(!text.contains("BEGIN") && !text.contains("hunter2"));

        // Other items are shown in full.
        assert_eq!(
            redacted_view(&login_json()).unwrap()["password"],
            "old-pass"
        );
    }

    #[test]
    fn list_entries_carry_no_secrets() {
        let entry = list_entry(&login_json()).unwrap();
        assert_eq!(entry.name, "AWS");
        assert_eq!(entry.username.as_deref(), Some("ops"));
        assert_eq!(entry.urls, ["https://aws.amazon.com"]);
        assert!(entry.favorite && entry.has_totp);
        let text = format!("{entry:?}");
        assert!(!text.contains("old-pass") && !text.contains("JBSWY3"));

        let card = serde_json::to_vec(&json!({
            "type": "card", "name": "Corporate Visa", "cardholder_name": "Alex",
            "number": "4111111111111111", "exp_month": "08", "exp_year": "2028", "code": "123"
        }))
        .unwrap();
        let entry = list_entry(&card).unwrap();
        assert_eq!(entry.expiry.as_deref(), Some("08/28"));
        let text = format!("{entry:?}");
        assert!(text.contains("1111") && !text.contains("4111111111111111"));
    }

    /// A real 1x1 PNG, as the browser extension would store a site's icon.
    const PNG_ICON: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    fn login_fields(extra: Value) -> Value {
        let mut fields = json!({
            "type": "login", "name": "GitHub", "username": "alex", "password": "pw",
            "urls": ["https://github.com"], "notes": "", "totp": ""
        });
        for (key, value) in extra.as_object().unwrap() {
            fields[key] = value.clone();
        }
        fields
    }

    #[test]
    fn a_login_can_carry_a_small_png_icon_that_shows_in_the_list_and_the_view() {
        let (_, plain) = new_item_json(&login_fields(json!({"icon": PNG_ICON}))).unwrap();
        assert_eq!(list_entry(&plain).unwrap().icon.as_deref(), Some(PNG_ICON));
        assert_eq!(redacted_view(&plain).unwrap()["icon"], PNG_ICON);
    }

    #[test]
    fn an_item_without_an_icon_writes_no_icon_key_so_older_apps_see_the_same_payload() {
        let (_, plain) = new_item_json(&login_fields(json!({}))).unwrap();
        let value: Value = serde_json::from_slice(&plain).unwrap();
        assert!(value.get("icon").is_none());
        assert_eq!(list_entry(&plain).unwrap().icon, None);
        // And a payload written before icons existed still decodes.
        assert_eq!(list_entry(&login_json()).unwrap().icon, None);
    }

    #[test]
    fn an_icon_that_is_not_a_small_png_data_url_is_refused() {
        let too_big = format!(
            "data:image/png;base64,iVBORw0KGgo{}",
            "A".repeat(MAX_ICON_LEN)
        );
        for bad in [
            "https://github.com/favicon.ico",
            "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
            "data:image/png;base64,",
            "data:image/png;base64,not base64!",
            "data:image/png;base64,AAAAAAAAAAAA", // base64, but not a PNG
            "javascript:alert(1)",
            too_big.as_str(),
        ] {
            let result = new_item_json(&login_fields(json!({"icon": bad})));
            assert!(
                matches!(result, Err(CoreError::InvalidInput)),
                "accepted {bad:.40}"
            );
        }
    }

    #[test]
    fn an_empty_icon_is_the_same_as_none() {
        let (_, plain) = new_item_json(&login_fields(json!({"icon": "  "}))).unwrap();
        assert_eq!(list_entry(&plain).unwrap().icon, None);
        let value: Value = serde_json::from_slice(&plain).unwrap();
        assert!(value.get("icon").is_none());
    }

    #[test]
    fn a_patch_can_set_and_clear_the_icon_and_touches_nothing_else() {
        let with_icon = patch_item_json(&login_json(), &json!({"icon": PNG_ICON}), NOW).unwrap();
        let value: Value = serde_json::from_slice(&with_icon).unwrap();
        assert_eq!(value["icon"], PNG_ICON);
        assert_eq!(value["password"], "old-pass");
        assert_eq!(value["attachments"][0]["id"], "a1");
        assert_eq!(value["from_a_newer_app"], json!({"keep": [1, 2, 3]}));

        // Editing something else leaves the icon alone.
        let later = patch_item_json(&with_icon, &json!({"password": "newer"}), NOW).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&later).unwrap()["icon"],
            PNG_ICON
        );

        // Clearing it works, and a bad one is refused without changing the item.
        let cleared = patch_item_json(&with_icon, &json!({"icon": null}), NOW).unwrap();
        assert_eq!(list_entry(&cleared).unwrap().icon, None);
        assert!(patch_item_json(&with_icon, &json!({"icon": "http://x/y.png"}), NOW).is_err());
    }

    #[test]
    fn a_copy_for_a_sync_conflict_keeps_the_icon() {
        let (_, plain) = new_item_json(&login_fields(json!({"icon": PNG_ICON}))).unwrap();
        let copy = copy_item_json(&plain, " (conflict)").unwrap();
        assert_eq!(list_entry(&copy).unwrap().icon.as_deref(), Some(PNG_ICON));
    }

    fn json_of(plaintext: &[u8]) -> Value {
        serde_json::from_slice(plaintext).unwrap()
    }

    fn with_password(current: &[u8], password: &str, now: u64) -> Vec<u8> {
        patch_item_json(current, &json!({ "password": password }), now).unwrap()
    }

    #[test]
    fn a_changed_password_is_kept_with_its_date_whichever_app_changed_it() {
        let patched = with_password(&login_json(), "second", NOW);
        let expected = json!([{"password": "old-pass", "changed_at": NOW}]);
        assert_eq!(json_of(&patched)["password_history"], expected);

        let mut payload: ItemPayload = serde_json::from_slice(&login_json()).unwrap();
        if let ItemPayload::Login { password, .. } = &mut payload {
            *password = "second".into();
        }
        let resaved = resave_item_json(&login_json(), &payload, NOW).unwrap();
        assert_eq!(json_of(&resaved)["password_history"], expected);

        assert_eq!(old_password(&patched, NOW).unwrap(), "old-pass");
        assert!(old_password(&patched, NOW + 1).is_err());
    }

    #[test]
    fn an_edit_that_leaves_the_password_alone_adds_no_history() {
        let patched = patch_item_json(&login_json(), &json!({"username": "me"}), NOW).unwrap();
        assert!(json_of(&patched).get("password_history").is_none());
        let same = with_password(&login_json(), "old-pass", NOW);
        assert!(json_of(&same).get("password_history").is_none());

        // An empty password was never one.
        let empty = with_password(&login_json(), "", NOW);
        let filled = with_password(&empty, "third", NOW + 5);
        assert_eq!(
            json_of(&filled)["password_history"],
            json!([{"password": "old-pass", "changed_at": NOW}])
        );
    }

    #[test]
    fn history_keeps_the_last_ten_passwords_once_each_newest_first() {
        let mut current = login_json();
        for n in 0..14 {
            // A clock that stands still, or goes back, still gives every entry its own date.
            current = with_password(&current, &format!("p{n}"), NOW - n);
        }
        let payload: ItemPayload = serde_json::from_slice(&current).unwrap();
        let history = &payload.meta().password_history;
        let kept: Vec<&str> = history.iter().map(|old| old.password.as_str()).collect();
        assert_eq!(
            kept,
            ["p12", "p11", "p10", "p9", "p8", "p7", "p6", "p5", "p4", "p3"]
        );
        assert!(history
            .windows(2)
            .all(|pair| pair[0].changed_at > pair[1].changed_at));

        // Going back to an old password and away again does not list it twice.
        let back = with_password(&with_password(&current, "p12", NOW), "last", NOW);
        let payload: ItemPayload = serde_json::from_slice(&back).unwrap();
        let history = &payload.meta().password_history;
        assert_eq!(history[0].password, "p12");
        assert_eq!(history.iter().filter(|o| o.password == "p12").count(), 1);
    }

    #[test]
    fn an_editor_cannot_write_history_or_the_trash() {
        for edit in [json!({"password_history": []}), json!({"trashed_at": NOW})] {
            assert_eq!(
                patch_item_json(&login_json(), &edit, NOW),
                Err(CoreError::InvalidInput)
            );
        }
        let changed = with_password(&login_json(), "second", NOW);
        let mut payload: ItemPayload = serde_json::from_slice(&changed).unwrap();
        payload.meta_mut().unwrap().password_history = vec![OldPassword {
            password: "made up".into(),
            changed_at: 1,
        }];
        let saved = resave_item_json(&changed, &payload, NOW).unwrap();
        assert_eq!(
            json_of(&saved)["password_history"],
            json_of(&changed)["password_history"]
        );

        let (_, plain) = new_item_json(&login_fields(json!({
            "trashed_at": NOW, "password_history": [{"password": "x", "changed_at": 1}]
        })))
        .unwrap();
        assert!(json_of(&plain).get("trashed_at").is_none());
        assert!(json_of(&plain).get("password_history").is_none());
    }

    #[test]
    fn clearing_the_history_leaves_the_rest_of_the_login() {
        let changed = with_password(&login_json(), "second", NOW);
        let cleared = json_of(&clear_old_passwords_json(&changed).unwrap());
        let mut expected = json_of(&changed);
        expected.as_object_mut().unwrap().remove("password_history");
        assert_eq!(cleared, expected);
    }

    #[test]
    fn views_and_list_rows_show_no_old_password() {
        let changed = with_password(&login_json(), "second", NOW);
        let view = redacted_view(&changed).unwrap();
        assert_eq!(view["password_history"], json!([{"changed_at": NOW}]));
        assert!(!view.to_string().contains("old-pass"));
        assert!(!format!("{:?}", list_entry(&changed).unwrap()).contains("old-pass"));
    }

    #[test]
    fn an_item_goes_to_the_trash_and_comes_back_unchanged() {
        let trashed = trash_item_json(&login_json(), NOW).unwrap();
        assert!(is_trashed(&trashed).unwrap());
        assert_eq!(list_entry(&trashed).unwrap().trashed_at, Some(NOW));
        // Trashing it again keeps the first date.
        assert_eq!(trash_item_json(&trashed, NOW + 9).unwrap(), trashed);

        let restored = restore_item_json(&trashed).unwrap();
        assert!(!is_trashed(&restored).unwrap());
        assert_eq!(json_of(&restored), json_of(&login_json()));

        // Works on a type this version does not know, but not on a folder.
        let unknown = br#"{"type":"passkey","name":"x"}"#;
        assert!(is_trashed(&trash_item_json(unknown, NOW).unwrap()).unwrap());
        let folder = br#"{"type":"folder","name":"Work"}"#;
        assert!(trash_item_json(folder, NOW).is_err());
    }

    #[test]
    fn editing_an_item_that_went_to_the_trash_brings_it_back() {
        let trashed = trash_item_json(&login_json(), NOW).unwrap();
        let edited = with_password(&trashed, "second", NOW);
        assert!(!is_trashed(&edited).unwrap());
        assert_eq!(
            json_of(&edited)["from_a_newer_app"],
            json!({"keep": [1, 2, 3]})
        );
    }
}
