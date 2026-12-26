use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::crypto::{self, Envelope, KdfParams, SCHEMA_VERSION};
use crate::error::{AppError, Result};
use crate::totp;
use crate::vault::{ImportEntry, ItemMeta, ItemPayload};

const B64: base64::engine::general_purpose::GeneralPurpose =
    base64::engine::general_purpose::STANDARD;

const BACKUP_FORMAT: &str = "myvault-backup";
const BACKUP_VERSION: u32 = 1;
const BACKUP_AAD: &[u8] = b"myvault:backup:v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupFile {
    pub format: String,
    pub version: u32,
    pub kdf: KdfParams,
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BackupPayload {
    format: String,
    version: u32,
    created_at: String,
    items: Vec<ItemPayload>,
    /// The id each item had, in the same order as `items`. Folders and SSH hosts
    /// point at other items by id, so a restore needs them. Backups made before
    /// folders existed have none.
    #[serde(default)]
    ids: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImportSummary {
    /// Items imported; folders and the trash are counted separately.
    pub total: usize,
    pub folders: usize,
    /// Items of a backup that were in its trash, and are in the trash here.
    pub trashed: usize,
    pub logins: usize,
    pub notes: usize,
    pub cards: usize,
    pub ssh_keys: usize,
    pub ssh_hosts: usize,
}

impl ImportSummary {
    pub fn from_entries(entries: &[ImportEntry]) -> Self {
        let mut summary = Self::default();
        for entry in entries {
            if crate::vault::in_trash(&entry.payload) {
                summary.trashed += 1;
                continue;
            }
            match &entry.payload {
                ItemPayload::Folder { .. } => {
                    summary.folders += 1;
                    continue;
                }
                ItemPayload::Login { .. } => summary.logins += 1,
                ItemPayload::Note { .. } => summary.notes += 1,
                ItemPayload::Card { .. } => summary.cards += 1,
                ItemPayload::SshKey { .. } => summary.ssh_keys += 1,
                ItemPayload::SshHost { .. } => summary.ssh_hosts += 1,
            }
            summary.total += 1;
        }
        summary
    }
}

/// Encrypts a backup of `(id, item)` pairs under a passphrase.
pub fn export_encrypted(items: &[(String, ItemPayload)], passphrase: &[u8]) -> Result<String> {
    if passphrase.is_empty() {
        return Err(AppError::InvalidInput);
    }
    let kdf = KdfParams::recommended()?;
    let key = crypto::derive_master_key(passphrase, &kdf)?;

    let payload = BackupPayload {
        format: BACKUP_FORMAT.to_string(),
        version: BACKUP_VERSION,
        created_at: "now".to_string(),
        items: items.iter().map(|(_, item)| item.clone()).collect(),
        ids: items.iter().map(|(id, _)| id.clone()).collect(),
    };
    let plaintext = serde_json::to_vec(&payload)?;
    let envelope = crypto::encrypt(&key, &plaintext, BACKUP_AAD)?;

    let backup_file = BackupFile {
        format: BACKUP_FORMAT.to_string(),
        version: BACKUP_VERSION,
        kdf,
        nonce: B64.encode(&envelope.nonce),
        ciphertext: B64.encode(&envelope.ciphertext),
    };

    Ok(serde_json::to_string_pretty(&backup_file)?)
}

pub fn import_encrypted(json_str: &str, passphrase: &[u8]) -> Result<Vec<ImportEntry>> {
    if passphrase.is_empty() {
        return Err(AppError::InvalidInput);
    }
    let file: BackupFile = serde_json::from_str(json_str).map_err(|_| AppError::InvalidInput)?;
    if file.format != BACKUP_FORMAT || file.version != BACKUP_VERSION {
        return Err(AppError::InvalidInput);
    }

    let key = crypto::derive_master_key(passphrase, &file.kdf)?;
    let envelope = Envelope {
        nonce: B64
            .decode(&file.nonce)
            .map_err(|_| AppError::InvalidInput)?,
        ciphertext: B64
            .decode(&file.ciphertext)
            .map_err(|_| AppError::InvalidInput)?,
    };

    let plaintext =
        crypto::decrypt(&key, &envelope, BACKUP_AAD).map_err(|_| AppError::InvalidPassword)?;
    let payload: BackupPayload =
        serde_json::from_slice(&plaintext).map_err(|_| AppError::InvalidInput)?;

    if payload.format != BACKUP_FORMAT || payload.version != BACKUP_VERSION {
        return Err(AppError::InvalidInput);
    }

    let mut ids = payload.ids.into_iter();
    Ok(payload
        .items
        .into_iter()
        .map(|payload| ImportEntry {
            source_id: ids.next(),
            payload,
        })
        .collect())
}

/// Wraps items from a source that has no ids of its own.
pub fn without_ids(items: Vec<ItemPayload>) -> Vec<ImportEntry> {
    items
        .into_iter()
        .map(|payload| ImportEntry {
            source_id: None,
            payload,
        })
        .collect()
}

fn escape_csv_field(val: &str) -> String {
    if val.contains(',') || val.contains('"') || val.contains('\n') || val.contains('\r') {
        format!("\"{}\"", val.replace('"', "\"\""))
    } else {
        val.to_string()
    }
}

/// The plain CSV's columns. New ones are only ever added at the end, so a spreadsheet
/// or script that reads the older columns by position keeps working.
const CSV_COLUMNS: [&str; 17] = [
    "type",
    "name",
    "username",
    "password",
    "urls",
    "notes",
    "hostname",
    "port",
    "key_type",
    "public_key",
    "cardholder_name",
    "number",
    "exp_month",
    "exp_year",
    "code",
    "pin",
    "totp",
];

/// One CSV line. Cells are given by column name, so a row cannot drift out of line
/// with the header; columns not mentioned are left empty.
fn csv_row(cells: &[(&str, &str)]) -> String {
    let mut row = vec![String::new(); CSV_COLUMNS.len()];
    for (column, value) in cells {
        let index = CSV_COLUMNS
            .iter()
            .position(|known| known == column)
            .expect("every column used here is in CSV_COLUMNS");
        row[index] = escape_csv_field(value);
    }
    row.join(",") + "\n"
}

pub fn export_csv(items: &[ItemPayload]) -> Result<String> {
    let mut out = CSV_COLUMNS.join(",") + "\n";
    for item in items {
        match item {
            // Folders are not rows; the plain CSV has no folder column.
            ItemPayload::Folder { .. } => {}
            ItemPayload::Login {
                name,
                username,
                password,
                urls,
                notes,
                totp,
                ..
            } => out.push_str(&csv_row(&[
                ("type", "login"),
                ("name", name),
                ("username", username),
                ("password", password),
                ("urls", &urls.join(";")),
                ("notes", notes),
                ("totp", totp),
            ])),
            ItemPayload::Note { name, content, .. } => out.push_str(&csv_row(&[
                ("type", "note"),
                ("name", name),
                ("notes", content),
            ])),
            ItemPayload::Card {
                name,
                cardholder_name,
                number,
                exp_month,
                exp_year,
                code,
                pin,
                notes,
                ..
            } => out.push_str(&csv_row(&[
                ("type", "card"),
                ("name", name),
                ("notes", notes),
                ("cardholder_name", cardholder_name),
                ("number", number),
                ("exp_month", exp_month),
                ("exp_year", exp_year),
                ("code", code),
                ("pin", pin),
            ])),
            ItemPayload::SshKey {
                name,
                key_type,
                public_key,
                notes,
                ..
            } => out.push_str(&csv_row(&[
                ("type", "ssh_key"),
                ("name", name),
                ("notes", notes),
                ("key_type", key_type),
                ("public_key", public_key),
            ])),
            ItemPayload::SshHost {
                name,
                hostname,
                port,
                username,
                notes,
                ..
            } => out.push_str(&csv_row(&[
                ("type", "ssh_host"),
                ("name", name),
                ("username", username),
                ("notes", notes),
                ("hostname", hostname),
                ("port", &port.to_string()),
            ])),
        }
    }
    Ok(out)
}

#[derive(Deserialize)]
struct BitwardenExport {
    #[serde(default)]
    encrypted: bool,
    #[serde(default)]
    folders: Vec<BitwardenFolder>,
    #[serde(default)]
    items: Vec<BitwardenItem>,
}

#[derive(Deserialize)]
struct BitwardenFolder {
    id: Option<String>,
    name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BitwardenItem {
    #[serde(rename = "type")]
    item_type: Option<u32>,
    name: Option<String>,
    notes: Option<String>,
    #[serde(default)]
    favorite: bool,
    folder_id: Option<String>,
    login: Option<BitwardenLogin>,
    card: Option<BitwardenCard>,
}

#[derive(Deserialize)]
struct BitwardenLogin {
    username: Option<String>,
    password: Option<String>,
    totp: Option<String>,
    #[serde(default)]
    uris: Vec<BitwardenUri>,
}

#[derive(Deserialize)]
struct BitwardenUri {
    uri: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BitwardenCard {
    cardholder_name: Option<String>,
    number: Option<String>,
    exp_month: Option<String>,
    exp_year: Option<String>,
    code: Option<String>,
}

/// Reads a Bitwarden JSON export. Its folders come first, each carrying Bitwarden's
/// id for it, and items point at them through `folder_id`; `vault::import_items`
/// swaps those ids for the new ones.
pub fn import_bitwarden_json(json_str: &str) -> Result<Vec<ImportEntry>> {
    let raw: Result<BitwardenExport> =
        serde_json::from_str(json_str).map_err(|_| AppError::InvalidInput);

    let (folders, items) = match raw {
        Ok(export) => {
            if export.encrypted {
                return Err(AppError::InvalidInput);
            }
            (export.folders, export.items)
        }
        Err(_) => {
            let direct_list: Vec<BitwardenItem> =
                serde_json::from_str(json_str).map_err(|_| AppError::InvalidInput)?;
            (Vec::new(), direct_list)
        }
    };

    let mut result = Vec::new();
    let mut folder_ids = std::collections::HashSet::new();
    for folder in folders {
        let (Some(id), Some(name)) = (folder.id, folder.name) else {
            continue;
        };
        if id.trim().is_empty() || name.trim().is_empty() {
            continue;
        }
        folder_ids.insert(id.clone());
        result.push(ImportEntry {
            source_id: Some(id),
            payload: ItemPayload::Folder {
                schema_version: SCHEMA_VERSION,
                name,
            },
        });
    }

    for item in items {
        let name = item.name.unwrap_or_else(|| "Untitled".to_string());
        let notes = item.notes.unwrap_or_default();
        let meta = ItemMeta {
            favorite: item.favorite,
            // A folder the export does not list leaves the item without one.
            folder_id: item.folder_id.filter(|id| folder_ids.contains(id)),
            ..ItemMeta::default()
        };
        let payload = match item.item_type {
            Some(1) => Some(login_from(item.login, name, notes, meta)),
            Some(2) => Some(ItemPayload::Note {
                schema_version: SCHEMA_VERSION,
                meta,
                name,
                content: notes,
            }),
            Some(3) => {
                let card = item.card.unwrap_or(BitwardenCard {
                    cardholder_name: None,
                    number: None,
                    exp_month: None,
                    exp_year: None,
                    code: None,
                });
                Some(ItemPayload::Card {
                    schema_version: SCHEMA_VERSION,
                    meta,
                    name,
                    cardholder_name: card.cardholder_name.unwrap_or_default(),
                    number: card.number.unwrap_or_default(),
                    exp_month: card.exp_month.unwrap_or_default(),
                    exp_year: card.exp_year.unwrap_or_default(),
                    code: card.code.unwrap_or_default(),
                    pin: String::new(),
                    notes,
                })
            }
            // Anything else with a login block is kept as a login.
            _ => item
                .login
                .map(|login| login_from(Some(login), name, notes, meta)),
        };
        if let Some(payload) = payload {
            result.push(ImportEntry {
                source_id: None,
                payload,
            });
        }
    }
    Ok(result)
}

fn login_from(
    login: Option<BitwardenLogin>,
    name: String,
    notes: String,
    meta: ItemMeta,
) -> ItemPayload {
    let (username, password, urls, secret) = match login {
        Some(login) => (
            login.username.unwrap_or_default(),
            login.password.unwrap_or_default(),
            login
                .uris
                .into_iter()
                .filter_map(|u| u.uri)
                .filter(|u| !u.trim().is_empty())
                .collect(),
            login.totp.unwrap_or_default(),
        ),
        None => (String::new(), String::new(), Vec::new(), String::new()),
    };
    let (totp, notes) = split_totp(secret, notes);
    ItemPayload::Login {
        schema_version: SCHEMA_VERSION,
        totp,
        meta,
        name,
        username,
        password,
        urls,
        notes,
    }
}

/// Sorts an imported one-time code secret into the login's `totp` field when it can
/// make codes. One that cannot (such as a Steam Guard secret) is kept in the notes
/// instead: an import is all or nothing, and the source's copy may be deleted next.
fn split_totp(secret: String, notes: String) -> (String, String) {
    let secret = secret.trim();
    if secret.is_empty() || totp::validate(secret).is_err() {
        if secret.is_empty() {
            return (String::new(), notes);
        }
        let kept = format!("One-time code secret from the import (not usable here): {secret}");
        let notes = if notes.trim().is_empty() {
            kept
        } else {
            format!("{notes}\n\n{kept}")
        };
        return (String::new(), notes);
    }
    (secret.to_string(), notes)
}

pub fn parse_csv_rows(content: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut current_row = Vec::new();
    let mut current_field = String::new();
    let mut in_quotes = false;
    let mut chars = content.chars().peekable();

    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    current_field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                current_field.push(c);
            }
        } else {
            match c {
                '"' => {
                    in_quotes = true;
                }
                ',' => {
                    current_row.push(std::mem::take(&mut current_field));
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    current_row.push(std::mem::take(&mut current_field));
                    if !current_row.iter().all(|f| f.trim().is_empty()) {
                        rows.push(std::mem::take(&mut current_row));
                    } else {
                        current_row.clear();
                    }
                }
                '\n' => {
                    current_row.push(std::mem::take(&mut current_field));
                    if !current_row.iter().all(|f| f.trim().is_empty()) {
                        rows.push(std::mem::take(&mut current_row));
                    } else {
                        current_row.clear();
                    }
                }
                _ => {
                    current_field.push(c);
                }
            }
        }
    }

    if in_quotes || !current_field.is_empty() || !current_row.is_empty() {
        current_row.push(current_field);
        if !current_row.iter().all(|f| f.trim().is_empty()) {
            rows.push(current_row);
        }
    }

    rows
}

pub fn import_1password_csv(csv_str: &str) -> Result<Vec<ItemPayload>> {
    let rows = parse_csv_rows(csv_str);
    if rows.is_empty() {
        return Ok(Vec::new());
    }

    let header: Vec<String> = rows[0]
        .iter()
        .map(|col| col.trim().to_lowercase())
        .collect();

    let find_col = |names: &[&str]| -> Option<usize> {
        header
            .iter()
            .position(|h| names.iter().any(|name| h == name))
    };

    let title_idx = find_col(&["title", "name"]).unwrap_or(0);
    let username_idx = find_col(&["username", "user", "login"]);
    let password_idx = find_col(&["password", "pass"]);
    let url_idx = find_col(&["url", "website", "websites"]);
    let notes_idx = find_col(&["notes", "note", "content", "comments"]);
    let type_idx = find_col(&["type", "category"]);
    let totp_idx = find_col(&["otpauth", "totp", "one-time password", "one time password"]);

    let mut result = Vec::new();

    for row in rows.into_iter().skip(1) {
        let get = |idx: Option<usize>| -> String {
            idx.and_then(|i| row.get(i)).cloned().unwrap_or_default()
        };

        let name = row.get(title_idx).cloned().unwrap_or_default();
        if name.trim().is_empty() {
            continue;
        }

        let item_type = get(type_idx).to_lowercase();
        let notes = get(notes_idx);

        if item_type.contains("note") {
            result.push(ItemPayload::Note {
                schema_version: SCHEMA_VERSION,
                meta: Default::default(),
                name,
                content: notes,
            });
        } else {
            let username = get(username_idx);
            let password = get(password_idx);
            let url_field = get(url_idx);
            let urls: Vec<String> = url_field
                .split(';')
                .map(str::trim)
                .filter(|u| !u.is_empty())
                .map(str::to_string)
                .collect();

            let (totp, notes) = split_totp(get(totp_idx), notes);
            result.push(ItemPayload::Login {
                schema_version: SCHEMA_VERSION,
                totp,
                meta: Default::default(),
                name,
                username,
                password,
                urls,
                notes,
            });
        }
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_login(name: &str) -> ItemPayload {
        ItemPayload::Login {
            schema_version: SCHEMA_VERSION,
            totp: String::new(),
            meta: Default::default(),
            name: name.to_string(),
            username: "alex@example.com".to_string(),
            password: "super-secret-password".to_string(),
            urls: vec![
                "https://example.com".to_string(),
                "https://sub.example.com".to_string(),
            ],
            notes: "Important account,\nmulti-line notes with \"quotes\"".to_string(),
        }
    }

    fn sample_note(name: &str) -> ItemPayload {
        ItemPayload::Note {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: name.to_string(),
            content: "Plaintext secure notes content".to_string(),
        }
    }

    #[test]
    fn encrypted_backup_roundtrip() {
        let items = vec![
            ("id-1".to_string(), sample_login("GitHub")),
            ("id-2".to_string(), sample_note("Recovery Codes")),
        ];
        let passphrase = b"correct-horse-battery-staple";

        let exported = export_encrypted(&items, passphrase).expect("export should succeed");
        assert!(exported.contains("myvault-backup"));

        let imported = import_encrypted(&exported, passphrase).expect("import should succeed");
        assert_eq!(imported.len(), 2);
        assert_eq!(imported[0].payload.name(), "GitHub");
        assert_eq!(imported[0].source_id.as_deref(), Some("id-1"));
        assert_eq!(imported[1].payload.name(), "Recovery Codes");
        assert_eq!(imported[1].source_id.as_deref(), Some("id-2"));
    }

    #[test]
    fn a_backup_made_before_ids_were_recorded_still_imports() {
        // The same encrypted payload as a version-1 backup, without the `ids` field.
        let kdf = KdfParams::recommended().unwrap();
        let key = crypto::derive_master_key(b"old-backup-pass", &kdf).unwrap();
        let plaintext = serde_json::json!({
            "format": BACKUP_FORMAT,
            "version": BACKUP_VERSION,
            "created_at": "now",
            "items": [serde_json::to_value(sample_login("Old")).unwrap()],
        })
        .to_string();
        let envelope = crypto::encrypt(&key, plaintext.as_bytes(), BACKUP_AAD).unwrap();
        let file = BackupFile {
            format: BACKUP_FORMAT.to_string(),
            version: BACKUP_VERSION,
            kdf,
            nonce: B64.encode(&envelope.nonce),
            ciphertext: B64.encode(&envelope.ciphertext),
        };

        let imported =
            import_encrypted(&serde_json::to_string(&file).unwrap(), b"old-backup-pass").unwrap();
        assert_eq!(imported.len(), 1);
        assert_eq!(imported[0].payload.name(), "Old");
        assert_eq!(imported[0].source_id, None);
    }

    #[test]
    fn the_summary_counts_folders_apart_from_items() {
        let folder = ItemPayload::Folder {
            schema_version: SCHEMA_VERSION,
            name: "Work".to_string(),
        };
        let entries = without_ids(vec![folder, sample_login("GitHub"), sample_note("Memo")]);
        let summary = ImportSummary::from_entries(&entries);
        assert_eq!(summary.folders, 1);
        assert_eq!(summary.total, 2);
        assert_eq!(summary.logins, 1);
        assert_eq!(summary.notes, 1);
    }

    #[test]
    fn encrypted_backup_rejects_wrong_passphrase() {
        let items = vec![("id-1".to_string(), sample_login("GitHub"))];
        let exported = export_encrypted(&items, b"right-password").unwrap();

        let err = import_encrypted(&exported, b"wrong-password");
        assert!(matches!(err, Err(AppError::InvalidPassword)));
    }

    #[test]
    fn encrypted_backup_rejects_empty_passphrase() {
        let items = vec![("id-1".to_string(), sample_login("GitHub"))];
        assert!(matches!(
            export_encrypted(&items, b""),
            Err(AppError::InvalidInput)
        ));
    }

    fn sample_card(name: &str) -> ItemPayload {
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

    #[test]
    fn a_card_survives_an_encrypted_backup() {
        let items = vec![("card-1".to_string(), sample_card("Visa"))];
        let exported = export_encrypted(&items, b"backup-pass").unwrap();
        let imported = import_encrypted(&exported, b"backup-pass").unwrap();
        assert_eq!(imported.len(), 1);
        assert_eq!(imported[0].source_id.as_deref(), Some("card-1"));
        assert_eq!(imported[0].payload, sample_card("Visa"));
    }

    #[test]
    fn the_summary_counts_cards() {
        let entries = without_ids(vec![sample_card("Visa"), sample_login("GitHub")]);
        let summary = ImportSummary::from_entries(&entries);
        assert_eq!(summary.cards, 1);
        assert_eq!(summary.logins, 1);
        assert_eq!(summary.total, 2);
    }

    #[test]
    fn csv_columns_only_grow_at_the_end() {
        let csv = export_csv(&[]).unwrap();
        assert_eq!(
            csv,
            "type,name,username,password,urls,notes,hostname,port,key_type,public_key,\
             cardholder_name,number,exp_month,exp_year,code,pin,totp\n"
        );
    }

    #[test]
    fn every_csv_row_has_a_cell_for_every_column() {
        let key = ItemPayload::SshKey {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: "deploy".to_string(),
            key_type: "ssh-ed25519".to_string(),
            public_key: "ssh-ed25519 AAAA".to_string(),
            private_key: "PRIVATE".to_string(),
            passphrase: String::new(),
            notes: "for CI".to_string(),
        };
        let host = ItemPayload::SshHost {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: "prod".to_string(),
            hostname: "prod.example.com".to_string(),
            port: 2222,
            username: "root".to_string(),
            auth: crate::vault::SshAuth::Key {
                key_item_id: "k".to_string(),
            },
            host_keys: Vec::new(),
            notes: "main server".to_string(),
        };
        let items = vec![
            sample_login("GitHub"),
            sample_note("Memo"),
            sample_card("Visa"),
            key,
            host,
        ];
        let rows = parse_csv_rows(&export_csv(&items).unwrap());
        assert_eq!(rows.len(), 6);
        for row in &rows {
            assert_eq!(row.len(), CSV_COLUMNS.len(), "row {row:?}");
        }
    }

    #[test]
    fn csv_puts_each_value_under_its_own_column() {
        let column = |name: &str| CSV_COLUMNS.iter().position(|c| *c == name).unwrap();
        let key = ItemPayload::SshKey {
            schema_version: SCHEMA_VERSION,
            meta: Default::default(),
            name: "deploy".to_string(),
            key_type: "ssh-ed25519".to_string(),
            public_key: "ssh-ed25519 AAAA".to_string(),
            private_key: "PRIVATE".to_string(),
            passphrase: String::new(),
            notes: "for CI".to_string(),
        };
        let rows = parse_csv_rows(&export_csv(&[sample_card("Visa"), key]).unwrap());

        let card = &rows[1];
        assert_eq!(card[column("type")], "card");
        assert_eq!(card[column("name")], "Visa");
        assert_eq!(card[column("notes")], "Travel card");
        assert_eq!(card[column("cardholder_name")], "Alex Doe");
        assert_eq!(card[column("number")], "4111111111111111");
        assert_eq!(card[column("exp_month")], "09");
        assert_eq!(card[column("exp_year")], "2030");
        assert_eq!(card[column("code")], "123");
        assert_eq!(card[column("pin")], "4321");
        assert_eq!(card[column("hostname")], "");

        let ssh_key = &rows[2];
        assert_eq!(ssh_key[column("type")], "ssh_key");
        assert_eq!(ssh_key[column("notes")], "for CI");
        assert_eq!(ssh_key[column("key_type")], "ssh-ed25519");
        assert_eq!(ssh_key[column("public_key")], "ssh-ed25519 AAAA");
        assert_eq!(ssh_key[column("hostname")], "");
        // The private key is never written to the plain CSV.
        assert!(!rows.iter().flatten().any(|cell| cell.contains("PRIVATE")));
    }

    fn login_with_totp(name: &str, totp: &str) -> ItemPayload {
        let mut payload = sample_login(name);
        if let ItemPayload::Login { totp: field, .. } = &mut payload {
            *field = totp.to_string();
        }
        payload
    }

    #[test]
    fn a_login_keeps_its_one_time_secret_through_a_backup_and_the_csv() {
        let login = login_with_totp("GitHub", "JBSWY3DPEHPK3PXP");
        let exported =
            export_encrypted(&[("l1".to_string(), login.clone())], b"backup-pass").unwrap();
        let imported = import_encrypted(&exported, b"backup-pass").unwrap();
        assert_eq!(imported[0].payload, login);

        let column = |name: &str| CSV_COLUMNS.iter().position(|c| *c == name).unwrap();
        let rows = parse_csv_rows(&export_csv(&[login]).unwrap());
        assert_eq!(rows[1][column("totp")], "JBSWY3DPEHPK3PXP");
    }

    #[test]
    fn import_bitwarden_reads_one_time_secrets() {
        let bw_json = r#"{
            "encrypted": false,
            "items": [
                { "type": 1, "name": "Secret", "notes": "n",
                  "login": { "username": "a", "password": "b", "totp": " jbsw y3dp ehpk 3pxp " } },
                { "type": 1, "name": "Link",
                  "login": { "totp": "otpauth://totp/Example:a?secret=JBSWY3DPEHPK3PXP&issuer=Example" } },
                { "type": 1, "name": "Steam", "notes": "my notes",
                  "login": { "totp": "steam://ABCDEFGHIJKLMNOP" } },
                { "type": 1, "name": "Steam no notes",
                  "login": { "totp": "steam://ABCDEFGHIJKLMNOP" } },
                { "type": 1, "name": "None", "login": { "username": "c" } }
            ]
        }"#;

        let entries = import_bitwarden_json(bw_json).expect("bitwarden import");
        let login = |index: usize| match &entries[index].payload {
            ItemPayload::Login { totp, notes, .. } => (totp.clone(), notes.clone()),
            other => panic!("expected login, got {other:?}"),
        };

        // Cleaned up when it is saved; kept as written here.
        assert_eq!(
            login(0),
            ("jbsw y3dp ehpk 3pxp".to_string(), "n".to_string())
        );
        assert_eq!(
            login(1).0,
            "otpauth://totp/Example:a?secret=JBSWY3DPEHPK3PXP&issuer=Example"
        );

        // A secret that cannot make codes is not lost and does not block the import.
        let (steam_totp, steam_notes) = login(2);
        assert_eq!(steam_totp, "");
        assert_eq!(
            steam_notes,
            "my notes\n\nOne-time code secret from the import (not usable here): steam://ABCDEFGHIJKLMNOP"
        );
        let (_, bare_notes) = login(3);
        assert_eq!(
            bare_notes,
            "One-time code secret from the import (not usable here): steam://ABCDEFGHIJKLMNOP"
        );

        assert_eq!(login(4), (String::new(), String::new()));
    }

    #[test]
    fn import_1password_reads_the_one_time_password_column() {
        let csv = "Title,Username,Password,OTPAuth,Notes\n\
Mail,me,pw,otpauth://totp/Mail:me?secret=JBSWY3DPEHPK3PXP,\n\
Bank,me,pw,,\n";
        let items = import_1password_csv(csv).expect("1password import");
        assert!(matches!(
            &items[0],
            ItemPayload::Login { totp, .. } if totp.starts_with("otpauth://totp/Mail")
        ));
        assert!(matches!(&items[1], ItemPayload::Login { totp, .. } if totp.is_empty()));
    }

    #[test]
    fn csv_export_and_parse_roundtrip() {
        let items = vec![sample_login("GitHub"), sample_note("Secret Memo")];
        let csv = export_csv(&items).expect("csv export");
        assert!(csv.starts_with(
            "type,name,username,password,urls,notes,hostname,port,key_type,public_key,"
        ));

        let rows = parse_csv_rows(&csv);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[1][0], "login");
        assert_eq!(rows[1][1], "GitHub");
        assert_eq!(rows[1][2], "alex@example.com");
        assert_eq!(rows[1][3], "super-secret-password");
        assert_eq!(rows[1][4], "https://example.com;https://sub.example.com");
        assert!(rows[1][5].contains("multi-line notes with \"quotes\""));

        assert_eq!(rows[2][0], "note");
        assert_eq!(rows[2][1], "Secret Memo");
        assert_eq!(rows[2][5], "Plaintext secure notes content");
    }

    #[test]
    fn import_bitwarden_standard_export() {
        let bw_json = r#"{
            "encrypted": false,
            "items": [
                {
                    "type": 1,
                    "name": "Bitwarden Login",
                    "notes": "some notes",
                    "login": {
                        "username": "user1",
                        "password": "pwd",
                        "uris": [{ "uri": "https://vault.bitwarden.com" }]
                    }
                },
                {
                    "type": 2,
                    "name": "Bitwarden Note",
                    "notes": "secret note text"
                }
            ]
        }"#;

        let items: Vec<ItemPayload> = import_bitwarden_json(bw_json)
            .expect("bitwarden import")
            .into_iter()
            .map(|entry| entry.payload)
            .collect();
        assert_eq!(items.len(), 2);

        match &items[0] {
            ItemPayload::Login {
                name,
                username,
                password,
                urls,
                notes,
                ..
            } => {
                assert_eq!(name, "Bitwarden Login");
                assert_eq!(username, "user1");
                assert_eq!(password, "pwd");
                assert_eq!(urls, &["https://vault.bitwarden.com"]);
                assert_eq!(notes, "some notes");
            }
            _ => panic!("expected login"),
        }

        match &items[1] {
            ItemPayload::Note { name, content, .. } => {
                assert_eq!(name, "Bitwarden Note");
                assert_eq!(content, "secret note text");
            }
            _ => panic!("expected note"),
        }
    }

    #[test]
    fn import_bitwarden_card() {
        let bw_json = r#"{
            "encrypted": false,
            "items": [
                {
                    "type": 3,
                    "name": "Travel card",
                    "notes": "for trips",
                    "card": {
                        "cardholderName": "Alex Doe",
                        "brand": "Visa",
                        "number": "4111 1111 1111 1111",
                        "expMonth": "9",
                        "expYear": "2030",
                        "code": "123"
                    }
                },
                { "type": 3, "name": "Empty card" }
            ]
        }"#;

        let entries = import_bitwarden_json(bw_json).expect("bitwarden import");
        assert_eq!(entries.len(), 2);
        match &entries[0].payload {
            ItemPayload::Card {
                name,
                cardholder_name,
                number,
                exp_month,
                exp_year,
                code,
                pin,
                notes,
                ..
            } => {
                assert_eq!(name, "Travel card");
                assert_eq!(cardholder_name, "Alex Doe");
                // Cleaned up when it is saved, not here.
                assert_eq!(number, "4111 1111 1111 1111");
                assert_eq!(exp_month, "9");
                assert_eq!(exp_year, "2030");
                assert_eq!(code, "123");
                assert_eq!(pin, "");
                assert_eq!(notes, "for trips");
            }
            other => panic!("expected card, got {other:?}"),
        }
        assert!(matches!(
            &entries[1].payload,
            ItemPayload::Card { number, .. } if number.is_empty()
        ));
    }

    #[test]
    fn import_bitwarden_keeps_favorites_and_folders() {
        let bw_json = r#"{
            "encrypted": false,
            "folders": [
                { "id": "bw-work", "name": "Work" },
                { "id": "", "name": "No id" },
                { "id": "bw-blank", "name": "  " }
            ],
            "items": [
                { "type": 1, "name": "Filed", "favorite": true, "folderId": "bw-work",
                  "login": { "username": "a", "password": "b" } },
                { "type": 2, "name": "Lost", "folderId": "bw-gone", "notes": "x" },
                { "type": 1, "name": "Plain", "login": { "username": "c" } }
            ]
        }"#;

        let entries = import_bitwarden_json(bw_json).expect("bitwarden import");
        // Only the folder with an id and a name is kept, and it comes first.
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].source_id.as_deref(), Some("bw-work"));
        assert!(matches!(
            &entries[0].payload,
            ItemPayload::Folder { name, .. } if name == "Work"
        ));

        let filed = entries[1].payload.meta();
        assert!(filed.favorite);
        assert_eq!(filed.folder_id.as_deref(), Some("bw-work"));

        // A folder the export does not list leaves the item unfiled.
        let lost = entries[2].payload.meta();
        assert!(!lost.favorite);
        assert_eq!(lost.folder_id, None);

        let plain = entries[3].payload.meta();
        assert!(!plain.favorite);
        assert_eq!(plain.folder_id, None);

        let summary = ImportSummary::from_entries(&entries);
        assert_eq!(summary.folders, 1);
        assert_eq!(summary.total, 3);
    }

    #[test]
    fn import_bitwarden_rejects_encrypted_export() {
        let bw_json = r#"{ "encrypted": true, "items": [] }"#;
        assert!(matches!(
            import_bitwarden_json(bw_json),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn import_1password_csv_format() {
        let op_csv = "Title,Username,Password,Website,Notes,Type\n\
My Bank,bankuser,bankpass,https://bank.com,\"PIN is 1234\",Login\n\
Server Passcodes,,,,Servers list,Secure Note\n";

        let items = import_1password_csv(op_csv).expect("1password import");
        assert_eq!(items.len(), 2);

        match &items[0] {
            ItemPayload::Login {
                name,
                username,
                password,
                urls,
                notes,
                ..
            } => {
                assert_eq!(name, "My Bank");
                assert_eq!(username, "bankuser");
                assert_eq!(password, "bankpass");
                assert_eq!(urls, &["https://bank.com"]);
                assert_eq!(notes, "PIN is 1234");
            }
            _ => panic!("expected login"),
        }

        match &items[1] {
            ItemPayload::Note { name, content, .. } => {
                assert_eq!(name, "Server Passcodes");
                assert_eq!(content, "Servers list");
            }
            _ => panic!("expected note"),
        }
    }
}
