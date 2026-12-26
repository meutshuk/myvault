//! Item payloads: what every vault item holds once decrypted, and the rules that keep
//! them well-formed. Shared by the desktop app and the browser extension.
//!
//! New fields are only ever added as `#[serde(default)]`, and `crypto::SCHEMA_VERSION`
//! is never bumped (it is bound into every item's AAD), so older payloads still decode.

use serde::{Deserialize, Serialize};
use serde_json::Value;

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

/// Data every item carries besides its own fields: where it is filed, which files it
/// holds and a small picture of its site. It is flattened into the payload JSON, so
/// `favorite`, `folder_id`, `attachments` and `icon` sit next to `name`, and payloads
/// written before these existed still decode (each falls back to its default).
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
}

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

    pub fn with_name_suffix(&self, suffix: &str) -> ItemPayload {
        let mut payload = self.clone();
        match &mut payload {
            ItemPayload::Login { name, .. }
            | ItemPayload::Note { name, .. }
            | ItemPayload::SshKey { name, .. }
            | ItemPayload::SshHost { name, .. }
            | ItemPayload::Card { name, .. }
            | ItemPayload::Folder { name, .. } => {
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

/// Keys an edit may never change: what kind of item it is, its payload version, and the
/// files it holds (only the attachment commands on desktop touch those).
const PROTECTED_KEYS: [&str; 3] = ["type", "schema_version", "attachments"];

/// Keys that hold secrets which must never be shown by a client that cannot keep them
/// in its own memory: they stay in the encrypted payload and are removed from views.
const SECRET_KEYS_SSH_KEY: [&str; 2] = ["private_key", "passphrase"];

fn parse_payload(plaintext: &[u8]) -> Result<Value> {
    serde_json::from_slice(plaintext).map_err(|_| CoreError::InvalidInput)
}

/// Makes the plaintext of a new item from the fields a client gives. The fields are read
/// as an `ItemPayload` (so desktop and extension write the same shape), cleaned up and
/// checked, then written out. `attachments` cannot be set on a new item.
pub fn new_item_json(fields: &Value) -> Result<(&'static str, Vec<u8>)> {
    let mut object = fields.as_object().cloned().ok_or(CoreError::InvalidInput)?;
    object.remove("attachments");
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
pub fn patch_item_json(current: &[u8], edit: &Value) -> Result<Vec<u8>> {
    let edit = edit.as_object().ok_or(CoreError::InvalidInput)?;
    if edit
        .keys()
        .any(|key| PROTECTED_KEYS.contains(&key.as_str()))
    {
        return Err(CoreError::InvalidInput);
    }
    let Value::Object(mut merged) = parse_payload(current)? else {
        return Err(CoreError::InvalidInput);
    };
    for (key, value) in edit {
        merged.insert(key.clone(), value.clone());
    }

    // Read it as a typed item to clean the values up and check them, then copy the cleaned
    // values for the edited keys back, leaving every other key exactly as stored.
    let mut payload: ItemPayload = serde_json::from_value(Value::Object(merged.clone()))
        .map_err(|_| CoreError::InvalidInput)?;
    payload.normalize();
    payload.validate()?;
    let Value::Object(cleaned) = serde_json::to_value(&payload).map_err(|_| CoreError::Internal)?
    else {
        return Err(CoreError::Internal);
    };
    for key in edit.keys() {
        if let Some(value) = cleaned.get(key) {
            merged.insert(key.clone(), value.clone());
        }
    }
    serde_json::to_vec(&Value::Object(merged)).map_err(|_| CoreError::Internal)
}

/// The plaintext of a stored item saved again as `payload`.
///
/// `payload` replaces every field this version knows, so a field it leaves out is cleared.
/// The stored fields it does not know (a newer app may have added some) stay as they were:
/// a typed payload has nowhere to put them, so without this every save would drop them.
pub fn resave_item_json(current: &[u8], payload: &ItemPayload) -> Result<Vec<u8>> {
    let Value::Object(mut saved) =
        serde_json::to_value(payload).map_err(|_| CoreError::Internal)?
    else {
        return Err(CoreError::Internal);
    };
    let stored = parse_payload(current)?;
    // What this version would have written for the stored item: anything else is unknown.
    let typed: ItemPayload =
        serde_json::from_value(stored.clone()).map_err(|_| CoreError::InvalidInput)?;
    let known = serde_json::to_value(&typed).map_err(|_| CoreError::Internal)?;
    if let (Value::Object(stored), true) = (stored, typed.type_str() == payload.type_str()) {
        for (key, value) in stored {
            if known.get(&key).is_none() {
                saved.entry(key).or_insert(value);
            }
        }
    }
    serde_json::to_vec(&Value::Object(saved)).map_err(|_| CoreError::Internal)
}

/// The plaintext of a copy of an item, for a sync conflict: the same fields with `suffix`
/// added to the name. Every field is kept, including ones this version does not know.
pub fn copy_item_json(current: &[u8], suffix: &str) -> Result<Vec<u8>> {
    let Value::Object(mut object) = parse_payload(current)? else {
        return Err(CoreError::InvalidInput);
    };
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
/// passphrases, which are removed. Those are only ever used by the desktop app.
pub fn redacted_view(plaintext: &[u8]) -> Result<Value> {
    let Value::Object(mut object) = parse_payload(plaintext)? else {
        return Err(CoreError::InvalidInput);
    };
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
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
        let patched = patch_item_json(&login_json(), &json!({"password": "new-pass"})).unwrap();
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
                patch_item_json(&login_json(), &edit),
                Err(CoreError::InvalidInput)
            );
        }
        assert_eq!(
            patch_item_json(&login_json(), &json!("password")),
            Err(CoreError::InvalidInput)
        );
    }

    #[test]
    fn a_patch_that_would_break_the_item_is_refused() {
        assert_eq!(
            patch_item_json(&login_json(), &json!({"name": "  "})),
            Err(CoreError::InvalidInput)
        );
        assert_eq!(
            patch_item_json(&login_json(), &json!({"totp": "not base32 !!"})),
            Err(CoreError::InvalidTotp)
        );
        assert_eq!(
            patch_item_json(&login_json(), &json!({"password": 5})),
            Err(CoreError::InvalidInput)
        );
    }

    #[test]
    fn a_patch_stores_cleaned_values_for_the_fields_it_edits() {
        let patched =
            patch_item_json(&login_json(), &json!({"totp": "jbsw y3dp-ehpk 3pxp"})).unwrap();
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
        let saved = resave_item_json(&login_json(), &payload).unwrap();
        let value: Value = serde_json::from_slice(&saved).unwrap();
        assert_eq!(value["password"], "new-pass");
        assert_eq!(value["from_a_newer_app"], json!({"keep": [1, 2, 3]}));
        assert_eq!(value["folder_id"], Value::Null);
        assert!(
            value.get("attachments").is_none(),
            "removed files stay gone"
        );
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
        let saved = resave_item_json(&login_json(), &note).unwrap();
        let value: Value = serde_json::from_slice(&saved).unwrap();
        assert!(value.get("password").is_none());
        assert!(value.get("from_a_newer_app").is_none());
        assert!(resave_item_json(b"not json", &note).is_err());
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
        let with_icon = patch_item_json(&login_json(), &json!({"icon": PNG_ICON})).unwrap();
        let value: Value = serde_json::from_slice(&with_icon).unwrap();
        assert_eq!(value["icon"], PNG_ICON);
        assert_eq!(value["password"], "old-pass");
        assert_eq!(value["attachments"][0]["id"], "a1");
        assert_eq!(value["from_a_newer_app"], json!({"keep": [1, 2, 3]}));

        // Editing something else leaves the icon alone.
        let later = patch_item_json(&with_icon, &json!({"password": "newer"})).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&later).unwrap()["icon"],
            PNG_ICON
        );

        // Clearing it works, and a bad one is refused without changing the item.
        let cleared = patch_item_json(&with_icon, &json!({"icon": null})).unwrap();
        assert_eq!(list_entry(&cleared).unwrap().icon, None);
        assert!(patch_item_json(&with_icon, &json!({"icon": "http://x/y.png"})).is_err());
    }

    #[test]
    fn a_copy_for_a_sync_conflict_keeps_the_icon() {
        let (_, plain) = new_item_json(&login_fields(json!({"icon": PNG_ICON}))).unwrap();
        let copy = copy_item_json(&plain, " (conflict)").unwrap();
        assert_eq!(list_entry(&copy).unwrap().icon.as_deref(), Some(PNG_ICON));
    }
}
