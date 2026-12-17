//! Item payloads: what every vault item holds once decrypted, and the rules that keep
//! them well-formed. Shared by the desktop app and the browser extension.
//!
//! New fields are only ever added as `#[serde(default)]`, and `crypto::SCHEMA_VERSION`
//! is never bumped (it is bound into every item's AAD), so older payloads still decode.

use serde::{Deserialize, Serialize};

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

/// Data every item carries besides its own fields: where it is filed and which files it
/// holds. It is flattened into the payload JSON, so `favorite`, `folder_id` and
/// `attachments` sit next to `name`, and payloads written before these existed still
/// decode (each falls back to its default).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ItemMeta {
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub folder_id: Option<String>,
    /// The files attached to the item. Only the attachment commands change this.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<AttachmentRef>,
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
};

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
