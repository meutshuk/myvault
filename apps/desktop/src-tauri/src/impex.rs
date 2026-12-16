use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::crypto::{self, Envelope, KdfParams, SCHEMA_VERSION};
use crate::error::{AppError, Result};
use crate::vault::{ImportEntry, ItemPayload};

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
    /// Items imported; folders are counted separately.
    pub total: usize,
    pub folders: usize,
    pub logins: usize,
    pub notes: usize,
    pub ssh_keys: usize,
    pub ssh_hosts: usize,
}

impl ImportSummary {
    pub fn from_entries(entries: &[ImportEntry]) -> Self {
        let mut summary = Self::default();
        for entry in entries {
            match &entry.payload {
                ItemPayload::Folder { .. } => {
                    summary.folders += 1;
                    continue;
                }
                ItemPayload::Login { .. } => summary.logins += 1,
                ItemPayload::Note { .. } => summary.notes += 1,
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

pub fn export_csv(items: &[ItemPayload]) -> Result<String> {
    let mut out =
        String::from("type,name,username,password,urls,notes,hostname,port,key_type,public_key\n");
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
                ..
            } => {
                out.push_str(&format!(
                    "login,{},{},{},{},{},,,,\n",
                    escape_csv_field(name),
                    escape_csv_field(username),
                    escape_csv_field(password),
                    escape_csv_field(&urls.join(";")),
                    escape_csv_field(notes)
                ));
            }
            ItemPayload::Note { name, content, .. } => {
                out.push_str(&format!(
                    "note,{},,,,{},,,,\n",
                    escape_csv_field(name),
                    escape_csv_field(content)
                ));
            }
            ItemPayload::SshKey {
                name,
                key_type,
                public_key,
                notes,
                ..
            } => {
                out.push_str(&format!(
                    "ssh_key,{},,,,,{},,,{},{}\n",
                    escape_csv_field(name),
                    escape_csv_field(notes),
                    escape_csv_field(key_type),
                    escape_csv_field(public_key)
                ));
            }
            ItemPayload::SshHost {
                name,
                hostname,
                port,
                username,
                notes,
                ..
            } => {
                out.push_str(&format!(
                    "ssh_host,{},{},,,{},{},{},,\n",
                    escape_csv_field(name),
                    escape_csv_field(username),
                    escape_csv_field(notes),
                    escape_csv_field(hostname),
                    port
                ));
            }
        }
    }
    Ok(out)
}

#[derive(Deserialize)]
struct BitwardenExport {
    #[serde(default)]
    encrypted: bool,
    #[serde(default)]
    items: Vec<BitwardenItem>,
}

#[derive(Deserialize)]
struct BitwardenItem {
    #[serde(rename = "type")]
    item_type: Option<u32>,
    name: Option<String>,
    notes: Option<String>,
    login: Option<BitwardenLogin>,
}

#[derive(Deserialize)]
struct BitwardenLogin {
    username: Option<String>,
    password: Option<String>,
    #[serde(default)]
    uris: Vec<BitwardenUri>,
}

#[derive(Deserialize)]
struct BitwardenUri {
    uri: Option<String>,
}

pub fn import_bitwarden_json(json_str: &str) -> Result<Vec<ItemPayload>> {
    let raw: Result<BitwardenExport> =
        serde_json::from_str(json_str).map_err(|_| AppError::InvalidInput);

    let items = match raw {
        Ok(export) => {
            if export.encrypted {
                return Err(AppError::InvalidInput);
            }
            export.items
        }
        Err(_) => {
            let direct_list: Vec<BitwardenItem> =
                serde_json::from_str(json_str).map_err(|_| AppError::InvalidInput)?;
            direct_list
        }
    };

    let mut result = Vec::new();
    for item in items {
        let name = item.name.unwrap_or_else(|| "Untitled".to_string());
        let notes = item.notes.unwrap_or_default();
        match item.item_type {
            Some(1) => {
                let (username, password, urls) = match item.login {
                    Some(login) => (
                        login.username.unwrap_or_default(),
                        login.password.unwrap_or_default(),
                        login
                            .uris
                            .into_iter()
                            .filter_map(|u| u.uri)
                            .filter(|u| !u.trim().is_empty())
                            .collect(),
                    ),
                    None => (String::new(), String::new(), Vec::new()),
                };
                result.push(ItemPayload::Login {
                    schema_version: SCHEMA_VERSION,
                    meta: Default::default(),
                    name,
                    username,
                    password,
                    urls,
                    notes,
                });
            }
            Some(2) => {
                result.push(ItemPayload::Note {
                    schema_version: SCHEMA_VERSION,
                    meta: Default::default(),
                    name,
                    content: notes,
                });
            }
            _ => {
                if let Some(login) = item.login {
                    let username = login.username.unwrap_or_default();
                    let password = login.password.unwrap_or_default();
                    let urls = login
                        .uris
                        .into_iter()
                        .filter_map(|u| u.uri)
                        .filter(|u| !u.trim().is_empty())
                        .collect();
                    result.push(ItemPayload::Login {
                        schema_version: SCHEMA_VERSION,
                        meta: Default::default(),
                        name,
                        username,
                        password,
                        urls,
                        notes,
                    });
                }
            }
        }
    }
    Ok(result)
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

            result.push(ItemPayload::Login {
                schema_version: SCHEMA_VERSION,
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

    #[test]
    fn csv_export_and_parse_roundtrip() {
        let items = vec![sample_login("GitHub"), sample_note("Secret Memo")];
        let csv = export_csv(&items).expect("csv export");
        assert!(csv.starts_with(
            "type,name,username,password,urls,notes,hostname,port,key_type,public_key\n"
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

        let items = import_bitwarden_json(bw_json).expect("bitwarden import");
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
