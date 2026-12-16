//! Files attached to items.
//!
//! A file is encrypted in Rust (`crypto::seal_attachment`) and kept as a blob in the
//! `attachments` table; the item's payload holds only a small reference to it (id, name,
//! size, type). Blobs are never edited: a changed file is a new blob. File bytes are read
//! and written here, never in the webview.
//!
//! Which blobs are still wanted is decided by reachability, not by bookkeeping: `sweep`
//! looks at every live item and releases any blob that none of them refers to. That is
//! idempotent and heals after a crash, a conflict copy, or a delete done on another device.

use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::Path;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto;
use crate::error::{AppError, Result};
use crate::storage::{
    self, ATTACHMENT_PENDING_DELETE, ATTACHMENT_PENDING_UPLOAD, ATTACHMENT_SYNCED,
};
use crate::vault::{self, ItemPayload, VaultSession};

/// The largest file one attachment may hold. The server enforces its own limit too.
pub const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;
/// Keeps an item's payload small enough to sync.
pub const MAX_PER_ITEM: usize = 50;
const MAX_NAME_CHARS: usize = 255;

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

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AttachmentState {
    /// Saved here, not on the server yet.
    PendingUpload,
    /// Here and on the server.
    Synced,
    /// The item has it, this device does not (yet).
    Missing,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AttachmentInfo {
    #[serde(flatten)]
    pub reference: AttachmentRef,
    pub state: AttachmentState,
}

/// A file name that is safe to show and to offer as a save name: no folders, no control
/// characters, not empty, not too long.
pub fn clean_file_name(raw: &str) -> String {
    let last = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last.chars().filter(|c| !c.is_control()).collect();
    let cleaned = cleaned.trim();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        return "file".to_string();
    }
    cleaned.chars().take(MAX_NAME_CHARS).collect()
}

/// A media type guessed from the extension. Only used to pick an icon.
pub fn mime_for(file_name: &str) -> &'static str {
    let extension = file_name
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "txt" | "log" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "zip" => "application/zip",
        "doc" | "docx" => "application/msword",
        "xls" | "xlsx" => "application/vnd.ms-excel",
        "key" | "pem" | "pub" => "application/x-pem-file",
        _ => "application/octet-stream",
    }
}

/// Reads a file for attaching, refusing anything over the limit before it is all in memory.
pub fn read_file(path: &Path) -> Result<Zeroizing<Vec<u8>>> {
    let file = File::open(path).map_err(|_| AppError::File)?;
    let metadata = file.metadata().map_err(|_| AppError::File)?;
    if !metadata.is_file() {
        return Err(AppError::File);
    }
    let length = usize::try_from(metadata.len()).map_err(|_| AppError::AttachmentTooLarge)?;
    if length > MAX_FILE_BYTES {
        return Err(AppError::AttachmentTooLarge);
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(length));
    // One byte more than the limit, in case the file grew since it was measured.
    file.take(MAX_FILE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| AppError::File)?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(AppError::AttachmentTooLarge);
    }
    Ok(bytes)
}

fn refs_of(payload: &ItemPayload) -> &[AttachmentRef] {
    &payload.meta().attachments
}

/// Everything must be true before a file is picked, so nobody chooses a file only to be
/// told it cannot be attached.
pub fn check_can_add(conn: &Connection, session: &VaultSession, item_id: &str) -> Result<()> {
    let mut payload = vault::get_item(conn, session, item_id)?;
    if payload.meta_mut().is_none() {
        return Err(AppError::InvalidInput);
    }
    if refs_of(&payload).len() >= MAX_PER_ITEM {
        return Err(AppError::TooManyAttachments);
    }
    Ok(())
}

/// Encrypts `bytes` as a new attachment of the item and saves the item with its new
/// reference. The blob and the item change together or not at all.
pub fn add_bytes(
    conn: &Connection,
    session: &VaultSession,
    item_id: &str,
    file_name: &str,
    bytes: &[u8],
) -> Result<AttachmentRef> {
    let key = session.vault_key()?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(AppError::AttachmentTooLarge);
    }
    check_can_add(conn, session, item_id)?;
    let mut payload = vault::get_item(conn, session, item_id)?;

    let file_name = clean_file_name(file_name);
    let reference = AttachmentRef {
        id: uuid::Uuid::new_v4().to_string(),
        mime: mime_for(&file_name).to_string(),
        file_name,
        size: bytes.len() as u64,
    };
    let blob = crypto::seal_attachment(key, &reference.id, bytes)?;

    let transaction = conn.unchecked_transaction()?;
    storage::put_attachment(conn, &reference.id, &blob, ATTACHMENT_PENDING_UPLOAD)?;
    payload
        .meta_mut()
        .ok_or(AppError::InvalidInput)?
        .attachments
        .push(reference.clone());
    vault::save_item(conn, session, Some(item_id.to_string()), &payload)?;
    transaction.commit()?;
    Ok(reference)
}

fn find_ref(payload: &ItemPayload, attachment_id: &str) -> Result<AttachmentRef> {
    refs_of(payload)
        .iter()
        .find(|reference| reference.id == attachment_id)
        .cloned()
        .ok_or(AppError::InvalidInput)
}

fn state_of(conn: &Connection, id: &str) -> Result<AttachmentState> {
    Ok(match storage::get_attachment(conn, id)? {
        Some(row) if row.state == ATTACHMENT_PENDING_UPLOAD => AttachmentState::PendingUpload,
        Some(row) if row.state == ATTACHMENT_SYNCED => AttachmentState::Synced,
        _ => AttachmentState::Missing,
    })
}

/// The files of an item and where each stands. No file contents.
pub fn list(
    conn: &Connection,
    session: &VaultSession,
    item_id: &str,
) -> Result<Vec<AttachmentInfo>> {
    let payload = vault::get_item(conn, session, item_id)?;
    refs_of(&payload)
        .iter()
        .map(|reference| {
            Ok(AttachmentInfo {
                reference: reference.clone(),
                state: state_of(conn, &reference.id)?,
            })
        })
        .collect()
}

/// The reference for a file this device can open, without opening it.
pub fn find_available(
    conn: &Connection,
    session: &VaultSession,
    item_id: &str,
    attachment_id: &str,
) -> Result<AttachmentRef> {
    let payload = vault::get_item(conn, session, item_id)?;
    let reference = find_ref(&payload, attachment_id)?;
    match state_of(conn, attachment_id)? {
        AttachmentState::Missing => Err(AppError::AttachmentMissing),
        _ => Ok(reference),
    }
}

/// The file itself, decrypted. The caller writes it out and drops it.
pub fn open_bytes(
    conn: &Connection,
    session: &VaultSession,
    item_id: &str,
    attachment_id: &str,
) -> Result<Zeroizing<Vec<u8>>> {
    let key = session.vault_key()?;
    find_available(conn, session, item_id, attachment_id)?;
    let row = storage::get_attachment(conn, attachment_id)?.ok_or(AppError::AttachmentMissing)?;
    crypto::open_attachment(key, attachment_id, &row.data)
}

/// Takes a file off an item and releases its blob if nothing else holds it.
pub fn remove(
    conn: &Connection,
    session: &VaultSession,
    item_id: &str,
    attachment_id: &str,
) -> Result<()> {
    session.vault_key()?;
    let mut payload = vault::get_item(conn, session, item_id)?;
    find_ref(&payload, attachment_id)?;
    payload
        .meta_mut()
        .ok_or(AppError::InvalidInput)?
        .attachments
        .retain(|reference| reference.id != attachment_id);

    let transaction = conn.unchecked_transaction()?;
    vault::save_item(conn, session, Some(item_id.to_string()), &payload)?;
    sweep(conn, session)?;
    transaction.commit()?;
    Ok(())
}

/// The attachment ids a decrypted payload refers to. Read from the JSON rather than from
/// `ItemPayload`, so an item of a type this build does not know still counts as holding
/// its files.
fn ids_in(plaintext: &[u8]) -> Result<Vec<String>> {
    let value: serde_json::Value = serde_json::from_slice(plaintext)?;
    Ok(value
        .get("attachments")
        .and_then(serde_json::Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|entry| entry.get("id")?.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default())
}

/// Every attachment id any live item refers to. A record that cannot be read fails the
/// whole call: not knowing what it refers to is not the same as it referring to nothing.
fn referenced_ids(conn: &Connection, session: &VaultSession) -> Result<HashSet<String>> {
    let key = session.vault_key()?;
    let mut referenced = HashSet::new();
    for record in storage::list_items(conn, false)? {
        let plaintext = vault::decrypt_plaintext(key, &record)?;
        referenced.extend(ids_in(&plaintext)?);
    }
    Ok(referenced)
}

/// Releases every blob that no live item refers to. Returns how many were released.
pub fn sweep(conn: &Connection, session: &VaultSession) -> Result<usize> {
    release_unreferenced(conn, &referenced_ids(conn, session)?)
}

fn release_unreferenced(conn: &Connection, referenced: &HashSet<String>) -> Result<usize> {
    let mut released = 0;
    for (id, state) in storage::list_attachment_states(conn)? {
        if state != ATTACHMENT_PENDING_DELETE && !referenced.contains(&id) {
            storage::release_attachment(conn, &id)?;
            released += 1;
        }
    }
    Ok(released)
}

// What a sync needs. The network calls are made by the caller; these only look at and
// change local state, so they can be tested without a server.

/// Blobs saved here that the server does not have yet.
pub fn pending_uploads(conn: &Connection) -> Result<Vec<String>> {
    storage::list_attachment_ids_in_state(conn, ATTACHMENT_PENDING_UPLOAD)
}

/// How many files are waiting to upload. Signing out would lose them.
pub fn pending_upload_count(conn: &Connection) -> Result<usize> {
    storage::count_attachments_in_state(conn, ATTACHMENT_PENDING_UPLOAD)
}

/// The blob to upload, unless the file was removed since the list was made.
pub fn blob_to_upload(conn: &Connection, id: &str) -> Result<Option<Vec<u8>>> {
    Ok(storage::get_attachment(conn, id)?
        .filter(|row| row.state == ATTACHMENT_PENDING_UPLOAD)
        .map(|row| row.data))
}

/// The server has the blob.
pub fn mark_uploaded(conn: &Connection, id: &str) -> Result<()> {
    storage::mark_attachment_uploaded(conn, id)
}

/// A copy of an item shares its files with the original. Another device may have deleted
/// the original's blobs from the server since, so the copy's are sent again; the server
/// says "already there" if they are still there.
pub fn mark_for_reupload(conn: &Connection, payload: &ItemPayload) -> Result<()> {
    for reference in refs_of(payload) {
        storage::mark_attachment_for_upload(conn, &reference.id)?;
    }
    Ok(())
}

/// What to do about attachments once the items have been pulled.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct AfterPull {
    /// Referred to by a live item, not on this device.
    pub to_download: Vec<String>,
    /// Nothing refers to them any more: the server can drop them.
    pub to_delete: Vec<String>,
}

/// Releases what pulled items no longer refer to, then lists what to fetch and what to
/// delete. A blob that is both released and referred to again is fetched, not deleted.
pub fn plan_after_pull(conn: &Connection, session: &VaultSession) -> Result<AfterPull> {
    let referenced = referenced_ids(conn, session)?;
    release_unreferenced(conn, &referenced)?;

    let states = storage::list_attachment_states(conn)?;
    let held: HashSet<&str> = states
        .iter()
        .filter(|(_, state)| state != ATTACHMENT_PENDING_DELETE)
        .map(|(id, _)| id.as_str())
        .collect();
    let mut to_download: Vec<String> = referenced
        .iter()
        .filter(|id| !held.contains(id.as_str()))
        .cloned()
        .collect();
    to_download.sort();
    let to_delete = states
        .iter()
        .filter(|(id, state)| state == ATTACHMENT_PENDING_DELETE && !referenced.contains(id))
        .map(|(id, _)| id.clone())
        .collect();
    Ok(AfterPull {
        to_download,
        to_delete,
    })
}

/// Keeps a blob fetched from the server, but only if it opens under its id with this
/// vault's key. A blob that does not (corrupted, or swapped by the server) is dropped and
/// `false` is returned. A file this device already holds is never overwritten.
pub fn store_downloaded(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    blob: &[u8],
) -> Result<bool> {
    let key = session.vault_key()?;
    if crypto::open_attachment(key, id, blob).is_err() {
        return Ok(false);
    }
    match storage::get_attachment(conn, id)? {
        Some(row) if row.state != ATTACHMENT_PENDING_DELETE => Ok(true),
        _ => {
            storage::put_attachment(conn, id, blob, ATTACHMENT_SYNCED)?;
            Ok(true)
        }
    }
}

/// The server has been told to delete the blob.
pub fn finish_delete(conn: &Connection, id: &str) -> Result<()> {
    storage::finish_attachment_delete(conn, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::ItemMeta;

    fn unlocked(conn: &Connection) -> VaultSession {
        let mut session = VaultSession::default();
        vault::create(conn, b"correct horse battery staple").unwrap();
        vault::unlock(conn, &mut session, b"correct horse battery staple").unwrap();
        session
    }

    fn login(name: &str) -> ItemPayload {
        ItemPayload::Login {
            schema_version: crypto::SCHEMA_VERSION,
            name: name.to_string(),
            username: "user".to_string(),
            password: "pw".to_string(),
            urls: Vec::new(),
            notes: String::new(),
            totp: String::new(),
            meta: ItemMeta::default(),
        }
    }

    fn note(name: &str) -> ItemPayload {
        ItemPayload::Note {
            schema_version: crypto::SCHEMA_VERSION,
            name: name.to_string(),
            content: "body".to_string(),
            meta: ItemMeta::default(),
        }
    }

    fn setup() -> (Connection, VaultSession, String) {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked(&conn);
        let id = vault::save_item(&conn, &session, None, &login("GitHub")).unwrap();
        (conn, session, id)
    }

    fn refs(conn: &Connection, session: &VaultSession, id: &str) -> Vec<AttachmentRef> {
        vault::get_item(conn, session, id)
            .unwrap()
            .meta()
            .attachments
            .clone()
    }

    fn state_in_db(conn: &Connection, id: &str) -> Option<String> {
        storage::get_attachment(conn, id)
            .unwrap()
            .map(|row| row.state)
    }

    #[test]
    fn file_names_lose_folders_control_characters_and_length() {
        assert_eq!(clean_file_name("report.pdf"), "report.pdf");
        assert_eq!(
            clean_file_name("/Users/me/Documents/report.pdf"),
            "report.pdf"
        );
        assert_eq!(clean_file_name("C:\\Users\\me\\report.pdf"), "report.pdf");
        assert_eq!(clean_file_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_file_name("bad\u{0}na\nme.txt"), "badname.txt");
        assert_eq!(clean_file_name("  spaced name.txt  "), "spaced name.txt");
        assert_eq!(clean_file_name(".env"), ".env");
        for empty in ["", "   ", ".", "..", "dir/", "\u{7}"] {
            assert_eq!(clean_file_name(empty), "file", "{empty:?}");
        }
        let long = "é".repeat(400);
        assert_eq!(clean_file_name(&long).chars().count(), 255);
    }

    #[test]
    fn the_type_is_guessed_from_the_extension() {
        assert_eq!(mime_for("a.PDF"), "application/pdf");
        assert_eq!(mime_for("photo.jpeg"), "image/jpeg");
        assert_eq!(mime_for("archive.tar.zip"), "application/zip");
        assert_eq!(mime_for("noextension"), "application/octet-stream");
        assert_eq!(mime_for("weird.xyz"), "application/octet-stream");
    }

    #[test]
    fn a_file_is_added_encrypted_and_listed() {
        let (conn, session, id) = setup();
        let reference = add_bytes(
            &conn,
            &session,
            &id,
            "/tmp/passport scan.pdf",
            b"%PDF-1.7 hello",
        )
        .unwrap();

        assert_eq!(reference.file_name, "passport scan.pdf");
        assert_eq!(reference.size, 14);
        assert_eq!(reference.mime, "application/pdf");
        assert_eq!(refs(&conn, &session, &id), vec![reference.clone()]);

        let listed = list(&conn, &session, &id).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].reference, reference);
        assert_eq!(listed[0].state, AttachmentState::PendingUpload);

        let opened = open_bytes(&conn, &session, &id, &reference.id).unwrap();
        assert_eq!(&opened[..], b"%PDF-1.7 hello");
    }

    #[test]
    fn the_stored_blob_is_ciphertext_of_the_right_length() {
        let (conn, session, id) = setup();
        let plaintext = b"very secret file contents".repeat(10);
        let reference = add_bytes(&conn, &session, &id, "a.txt", &plaintext).unwrap();

        let row = storage::get_attachment(&conn, &reference.id)
            .unwrap()
            .unwrap();
        assert_eq!(
            row.data.len(),
            plaintext.len() + crypto::ATTACHMENT_OVERHEAD
        );
        assert_eq!(row.size as usize, row.data.len());
        assert!(!row
            .data
            .windows(b"very secret".len())
            .any(|window| window == b"very secret"));
        assert_eq!(row.state, ATTACHMENT_PENDING_UPLOAD);
    }

    #[test]
    fn adding_a_file_bumps_the_item_and_marks_it_for_sync() {
        let (conn, session, id) = setup();
        let before = storage::get_item(&conn, &id).unwrap().unwrap();
        add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        let after = storage::get_item(&conn, &id).unwrap().unwrap();
        assert_eq!(after.version, before.version + 1);
        assert!(after.dirty);
    }

    #[test]
    fn an_empty_file_can_be_attached() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "empty.txt", b"").unwrap();
        assert_eq!(reference.size, 0);
        assert!(open_bytes(&conn, &session, &id, &reference.id)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn a_file_over_ten_mib_is_refused_and_nothing_changes() {
        let (conn, session, id) = setup();
        let too_big = vec![0u8; MAX_FILE_BYTES + 1];
        assert!(matches!(
            add_bytes(&conn, &session, &id, "big.bin", &too_big),
            Err(AppError::AttachmentTooLarge)
        ));
        assert!(refs(&conn, &session, &id).is_empty());
        assert!(storage::list_attachment_states(&conn).unwrap().is_empty());

        // Exactly the limit is fine.
        let exactly = vec![0u8; MAX_FILE_BYTES];
        assert!(add_bytes(&conn, &session, &id, "just-right.bin", &exactly).is_ok());
    }

    #[test]
    fn an_item_holds_at_most_fifty_files() {
        let (conn, session, id) = setup();
        for index in 0..MAX_PER_ITEM {
            add_bytes(&conn, &session, &id, &format!("f{index}.txt"), b"x").unwrap();
        }
        assert!(matches!(
            check_can_add(&conn, &session, &id),
            Err(AppError::TooManyAttachments)
        ));
        assert!(matches!(
            add_bytes(&conn, &session, &id, "one-too-many.txt", b"x"),
            Err(AppError::TooManyAttachments)
        ));
        assert_eq!(refs(&conn, &session, &id).len(), MAX_PER_ITEM);
    }

    #[test]
    fn files_can_be_added_to_every_kind_of_item_except_a_folder() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked(&conn);
        let note_id = vault::save_item(&conn, &session, None, &note("Note")).unwrap();
        assert!(add_bytes(&conn, &session, &note_id, "a.txt", b"x").is_ok());

        let folder_id = vault::save_folder(&conn, &session, None, "Work").unwrap();
        assert!(matches!(
            add_bytes(&conn, &session, &folder_id, "a.txt", b"x"),
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            check_can_add(&conn, &session, &folder_id),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn adding_needs_an_existing_item_and_an_unlocked_vault() {
        let (conn, session, id) = setup();
        assert!(matches!(
            add_bytes(&conn, &session, "missing", "a.txt", b"x"),
            Err(AppError::ItemNotFound)
        ));

        let locked = VaultSession::default();
        assert!(matches!(
            add_bytes(&conn, &locked, &id, "a.txt", b"x"),
            Err(AppError::Locked)
        ));
        assert!(matches!(
            check_can_add(&conn, &locked, &id),
            Err(AppError::Locked)
        ));
        assert!(matches!(list(&conn, &locked, &id), Err(AppError::Locked)));
        assert!(matches!(
            open_bytes(&conn, &locked, &id, "x"),
            Err(AppError::Locked)
        ));
        assert!(matches!(
            remove(&conn, &locked, &id, "x"),
            Err(AppError::Locked)
        ));
        assert!(matches!(sweep(&conn, &locked), Err(AppError::Locked)));
    }

    #[test]
    fn a_failed_save_leaves_no_orphan_blob() {
        let (conn, session, id) = setup();
        // Make the item fail validation so the save inside add_bytes errors.
        let mut broken = vault::get_item(&conn, &session, &id).unwrap();
        if let ItemPayload::Login { name, .. } = &mut broken {
            name.clear();
        }
        let aad = crypto::item_aad(&id, "login", crypto::SCHEMA_VERSION);
        let key = session.vault_key().unwrap();
        let envelope = crypto::encrypt(key, &serde_json::to_vec(&broken).unwrap(), &aad).unwrap();
        let mut record = storage::get_item(&conn, &id).unwrap().unwrap();
        record.ciphertext = envelope.ciphertext;
        record.nonce = envelope.nonce;
        storage::upsert_item(&conn, &record).unwrap();

        // It fails in the save, after the blob was written inside the transaction.
        assert!(matches!(
            add_bytes(&conn, &session, &id, "a.txt", b"x"),
            Err(AppError::InvalidInput)
        ));
        assert!(storage::list_attachment_states(&conn).unwrap().is_empty());
    }

    #[test]
    fn a_blob_does_not_open_as_another_attachment_of_the_item() {
        let (conn, session, id) = setup();
        let first = add_bytes(&conn, &session, &id, "first.txt", b"first").unwrap();
        let second = add_bytes(&conn, &session, &id, "second.txt", b"second").unwrap();

        // Swap the two stored blobs behind the vault's back.
        let a = storage::get_attachment(&conn, &first.id).unwrap().unwrap();
        let b = storage::get_attachment(&conn, &second.id).unwrap().unwrap();
        storage::put_attachment(&conn, &first.id, &b.data, &a.state).unwrap();
        storage::put_attachment(&conn, &second.id, &a.data, &b.state).unwrap();

        assert!(matches!(
            open_bytes(&conn, &session, &id, &first.id),
            Err(AppError::Decryption)
        ));
        assert!(matches!(
            open_bytes(&conn, &session, &id, &second.id),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn a_tampered_blob_is_rejected() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"hello there").unwrap();
        let mut row = storage::get_attachment(&conn, &reference.id)
            .unwrap()
            .unwrap();
        let last = row.data.len() - 1;
        row.data[last] ^= 1;
        storage::put_attachment(&conn, &reference.id, &row.data, &row.state).unwrap();

        assert!(matches!(
            open_bytes(&conn, &session, &id, &reference.id),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn a_file_that_is_not_on_this_device_cannot_be_opened() {
        let (conn, session, id) = setup();
        // An item synced from another device refers to a blob that is not downloaded yet.
        let mut payload = vault::get_item(&conn, &session, &id).unwrap();
        payload.meta_mut().unwrap().attachments.push(AttachmentRef {
            id: "remote-only".to_string(),
            file_name: "scan.pdf".to_string(),
            size: 10,
            mime: "application/pdf".to_string(),
        });
        vault::save_item(&conn, &session, Some(id.clone()), &payload).unwrap();

        let listed = list(&conn, &session, &id).unwrap();
        assert_eq!(listed[0].state, AttachmentState::Missing);
        assert!(matches!(
            open_bytes(&conn, &session, &id, "remote-only"),
            Err(AppError::AttachmentMissing)
        ));
        assert!(matches!(
            find_available(&conn, &session, &id, "remote-only"),
            Err(AppError::AttachmentMissing)
        ));
    }

    #[test]
    fn only_a_file_the_item_holds_can_be_opened_through_it() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked(&conn);
        let mine = vault::save_item(&conn, &session, None, &login("Mine")).unwrap();
        let theirs = vault::save_item(&conn, &session, None, &login("Theirs")).unwrap();
        let reference = add_bytes(&conn, &session, &theirs, "a.txt", b"x").unwrap();

        assert!(matches!(
            open_bytes(&conn, &session, &mine, &reference.id),
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            remove(&conn, &session, &mine, &reference.id),
            Err(AppError::InvalidInput)
        ));
        // Nothing was touched.
        assert!(open_bytes(&conn, &session, &theirs, &reference.id).is_ok());
    }

    #[test]
    fn removing_a_file_releases_its_blob() {
        let (conn, session, id) = setup();
        let keep = add_bytes(&conn, &session, &id, "keep.txt", b"keep").unwrap();
        let drop = add_bytes(&conn, &session, &id, "drop.txt", b"drop").unwrap();

        remove(&conn, &session, &id, &drop.id).unwrap();

        assert_eq!(refs(&conn, &session, &id), vec![keep.clone()]);
        let released = storage::get_attachment(&conn, &drop.id).unwrap().unwrap();
        assert_eq!(released.state, ATTACHMENT_PENDING_DELETE);
        assert!(released.data.is_empty(), "the bytes are dropped at once");
        assert_eq!(
            state_in_db(&conn, &keep.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
        assert!(open_bytes(&conn, &session, &id, &keep.id).is_ok());
    }

    #[test]
    fn removing_a_file_bumps_the_item_and_marks_it_for_sync() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        let before = storage::get_item(&conn, &id).unwrap().unwrap();
        remove(&conn, &session, &id, &reference.id).unwrap();
        let after = storage::get_item(&conn, &id).unwrap().unwrap();
        assert_eq!(after.version, before.version + 1);
        assert!(after.dirty);
    }

    #[test]
    fn a_blob_two_items_share_survives_until_both_let_go() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "shared.txt", b"shared").unwrap();
        // A conflict copy is a new item with the same references.
        let original = vault::get_item(&conn, &session, &id).unwrap();
        let copy_id = vault::save_item(
            &conn,
            &session,
            None,
            &original.with_name_suffix(" (conflict copy)"),
        )
        .unwrap();
        assert_eq!(refs(&conn, &session, &copy_id), vec![reference.clone()]);

        remove(&conn, &session, &id, &reference.id).unwrap();
        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD),
            "the copy still holds it"
        );
        assert!(open_bytes(&conn, &session, &copy_id, &reference.id).is_ok());

        remove(&conn, &session, &copy_id, &reference.id).unwrap();
        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_PENDING_DELETE)
        );
    }

    #[test]
    fn deleting_an_item_releases_its_files_but_not_shared_ones() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked(&conn);
        let first = vault::save_item(&conn, &session, None, &login("First")).unwrap();
        let second = vault::save_item(&conn, &session, None, &login("Second")).unwrap();
        let own = add_bytes(&conn, &session, &first, "own.txt", b"own").unwrap();
        let shared = add_bytes(&conn, &session, &first, "shared.txt", b"shared").unwrap();
        let mut payload = vault::get_item(&conn, &session, &second).unwrap();
        payload.meta_mut().unwrap().attachments.push(shared.clone());
        vault::save_item(&conn, &session, Some(second.clone()), &payload).unwrap();

        vault::delete_item(&conn, &session, &first).unwrap();

        assert_eq!(
            state_in_db(&conn, &own.id).as_deref(),
            Some(ATTACHMENT_PENDING_DELETE)
        );
        assert_eq!(
            state_in_db(&conn, &shared.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
        assert!(open_bytes(&conn, &session, &second, &shared.id).is_ok());
    }

    #[test]
    fn deleting_an_item_still_works_when_another_record_cannot_be_read() {
        let conn = storage::open_in_memory().unwrap();
        let session = unlocked(&conn);
        let victim = vault::save_item(&conn, &session, None, &login("Victim")).unwrap();
        let other = vault::save_item(&conn, &session, None, &login("Other")).unwrap();
        let reference = add_bytes(&conn, &session, &victim, "a.txt", b"x").unwrap();

        // Corrupt the other item's ciphertext.
        let mut record = storage::get_item(&conn, &other).unwrap().unwrap();
        record.ciphertext[0] ^= 1;
        storage::upsert_item(&conn, &record).unwrap();

        // The delete goes through; the blob is kept because it cannot be proved unused.
        vault::delete_item(&conn, &session, &victim).unwrap();
        assert!(storage::get_item(&conn, &victim).unwrap().unwrap().deleted);
        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
    }

    #[test]
    fn sweep_is_idempotent_and_leaves_referenced_blobs_alone() {
        let (conn, session, id) = setup();
        let kept = add_bytes(&conn, &session, &id, "kept.txt", b"kept").unwrap();
        storage::put_attachment(&conn, "stray", b"stray bytes", ATTACHMENT_SYNCED).unwrap();

        assert_eq!(sweep(&conn, &session).unwrap(), 1);
        assert_eq!(sweep(&conn, &session).unwrap(), 0);
        assert_eq!(
            state_in_db(&conn, "stray").as_deref(),
            Some(ATTACHMENT_PENDING_DELETE)
        );
        assert_eq!(
            state_in_db(&conn, &kept.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
    }

    #[test]
    fn sweep_counts_the_files_of_an_item_type_it_does_not_know() {
        let (conn, session, _id) = setup();
        storage::put_attachment(&conn, "future-blob", b"bytes", ATTACHMENT_SYNCED).unwrap();

        // An item from a newer app: a type this build cannot decode, with an attachment.
        let key = session.vault_key().unwrap();
        let json = r#"{"type":"passkey","schema_version":1,"name":"x","attachments":[{"id":"future-blob","file_name":"f","size":5}]}"#;
        let aad = crypto::item_aad("future-item", "passkey", crypto::SCHEMA_VERSION);
        let envelope = crypto::encrypt(key, json.as_bytes(), &aad).unwrap();
        storage::upsert_item(
            &conn,
            &storage::ItemRecord {
                id: "future-item".to_string(),
                item_type: "passkey".to_string(),
                ciphertext: envelope.ciphertext,
                nonce: envelope.nonce,
                version: 1,
                deleted: false,
                dirty: false,
                synced_version: 1,
                created_at: "2026-01-01T00:00:00.000Z".to_string(),
                updated_at: "2026-01-01T00:00:00.000Z".to_string(),
            },
        )
        .unwrap();

        assert_eq!(sweep(&conn, &session).unwrap(), 0);
        assert_eq!(
            state_in_db(&conn, "future-blob").as_deref(),
            Some(ATTACHMENT_SYNCED)
        );
    }

    #[test]
    fn sweep_stops_when_a_live_record_cannot_be_read() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        let mut record = storage::get_item(&conn, &id).unwrap().unwrap();
        record.ciphertext[0] ^= 1;
        storage::upsert_item(&conn, &record).unwrap();

        assert!(sweep(&conn, &session).is_err());
        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD),
            "nothing is released when references cannot be proved"
        );
    }

    #[test]
    fn a_deleted_items_files_do_not_count_as_referenced() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        // Tombstone the item without going through delete_item, as a pulled delete would.
        let mut record = storage::get_item(&conn, &id).unwrap().unwrap();
        record.deleted = true;
        storage::upsert_item(&conn, &record).unwrap();

        assert_eq!(sweep(&conn, &session).unwrap(), 1);
        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_PENDING_DELETE)
        );
    }

    #[test]
    fn editing_an_item_in_the_editor_keeps_its_files() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();

        // The editor sends the whole payload back, here with the list tampered with.
        let mut edited = vault::get_item(&conn, &session, &id).unwrap();
        if let ItemPayload::Login { name, .. } = &mut edited {
            *name = "Renamed".to_string();
        }
        edited.meta_mut().unwrap().attachments = vec![AttachmentRef {
            id: "made-up".to_string(),
            file_name: "evil.exe".to_string(),
            size: 1,
            mime: String::new(),
        }];
        vault::save_edited_item(&conn, &session, Some(id.clone()), &edited).unwrap();

        let saved = vault::get_item(&conn, &session, &id).unwrap();
        assert_eq!(saved.name(), "Renamed");
        assert_eq!(saved.meta().attachments, vec![reference]);
    }

    #[test]
    fn a_new_item_from_the_editor_starts_without_files() {
        let (conn, session, _id) = setup();
        let mut payload = login("New");
        payload.meta_mut().unwrap().attachments = vec![AttachmentRef {
            id: "made-up".to_string(),
            file_name: "evil.exe".to_string(),
            size: 1,
            mime: String::new(),
        }];
        let new_id = vault::save_edited_item(&conn, &session, None, &payload).unwrap();
        assert!(refs(&conn, &session, &new_id).is_empty());
    }

    #[test]
    fn an_imported_item_does_not_bring_dangling_references() {
        let (conn, session, _id) = setup();
        let mut payload = login("Imported");
        payload.meta_mut().unwrap().attachments = vec![AttachmentRef {
            id: "from-another-vault".to_string(),
            file_name: "a.pdf".to_string(),
            size: 1,
            mime: String::new(),
        }];
        vault::import_items(
            &conn,
            &session,
            vec![vault::ImportEntry {
                source_id: None,
                payload,
            }],
        )
        .unwrap();

        let imported = vault::list_items(&conn, &session)
            .unwrap()
            .into_iter()
            .find(|entry| entry.name == "Imported")
            .unwrap();
        assert!(refs(&conn, &session, &imported.id).is_empty());
    }

    #[test]
    fn organising_an_item_keeps_its_files() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        vault::set_favorite(&conn, &session, &id, true).unwrap();
        let folder = vault::save_folder(&conn, &session, None, "Work").unwrap();
        vault::set_folder(&conn, &session, &id, Some(folder)).unwrap();
        assert_eq!(refs(&conn, &session, &id), vec![reference]);
    }

    #[test]
    fn references_are_stored_flat_and_an_item_without_files_adds_nothing() {
        let (conn, session, id) = setup();
        let plain = serde_json::to_value(vault::get_item(&conn, &session, &id).unwrap()).unwrap();
        assert!(plain.get("attachments").is_none());

        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        let with = serde_json::to_value(vault::get_item(&conn, &session, &id).unwrap()).unwrap();
        assert_eq!(with["attachments"][0]["id"], reference.id.as_str());
        assert_eq!(with["attachments"][0]["file_name"], "a.txt");
    }

    #[test]
    fn a_payload_from_before_attachments_still_decodes() {
        let payload: ItemPayload =
            serde_json::from_str(r#"{"type":"note","name":"Old","content":"c","favorite":true}"#)
                .unwrap();
        assert!(payload.meta().attachments.is_empty());
        assert!(payload.meta().favorite);
    }

    #[test]
    fn the_file_names_are_not_in_the_stored_item_in_plaintext() {
        let (conn, session, id) = setup();
        add_bytes(&conn, &session, &id, "tax-return-2025.pdf", b"x").unwrap();
        let record = storage::get_item(&conn, &id).unwrap().unwrap();
        let raw = String::from_utf8_lossy(&record.ciphertext).to_string();
        assert!(!raw.contains("tax-return"));
    }

    #[test]
    fn read_file_reads_a_file_and_refuses_folders_missing_files_and_big_ones() {
        let dir = std::env::temp_dir().join(format!("myvault-att-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let small = dir.join("small.txt");
        std::fs::write(&small, b"hello").unwrap();
        assert_eq!(&read_file(&small).unwrap()[..], b"hello");

        assert!(matches!(read_file(&dir), Err(AppError::File)));
        assert!(matches!(
            read_file(&dir.join("missing.txt")),
            Err(AppError::File)
        ));

        let big = dir.join("big.bin");
        let file = File::create(&big).unwrap();
        file.set_len(MAX_FILE_BYTES as u64 + 1).unwrap();
        assert!(matches!(read_file(&big), Err(AppError::AttachmentTooLarge)));

        let exact = dir.join("exact.bin");
        let file = File::create(&exact).unwrap();
        file.set_len(MAX_FILE_BYTES as u64).unwrap();
        assert_eq!(read_file(&exact).unwrap().len(), MAX_FILE_BYTES);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn signing_out_clears_every_blob() {
        let (conn, session, id) = setup();
        add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        assert_eq!(storage::list_attachment_states(&conn).unwrap().len(), 1);
        storage::reset(&conn).unwrap();
        assert!(storage::list_attachment_states(&conn).unwrap().is_empty());
    }

    #[test]
    fn a_file_removed_while_it_was_uploading_is_not_marked_synced() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        // The upload started; meanwhile the file was removed from the item.
        assert!(blob_to_upload(&conn, &reference.id).unwrap().is_some());
        remove(&conn, &session, &id, &reference.id).unwrap();

        mark_uploaded(&conn, &reference.id).unwrap();

        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_PENDING_DELETE),
            "still to be deleted from the server"
        );
        assert!(blob_to_upload(&conn, &reference.id).unwrap().is_none());
    }

    #[test]
    fn only_files_waiting_to_upload_are_listed_and_counted() {
        let (conn, session, id) = setup();
        let first = add_bytes(&conn, &session, &id, "a.txt", b"a").unwrap();
        let second = add_bytes(&conn, &session, &id, "b.txt", b"b").unwrap();
        assert_eq!(pending_upload_count(&conn).unwrap(), 2);

        mark_uploaded(&conn, &first.id).unwrap();
        assert_eq!(pending_uploads(&conn).unwrap(), vec![second.id.clone()]);
        assert_eq!(pending_upload_count(&conn).unwrap(), 1);
        assert!(blob_to_upload(&conn, &first.id).unwrap().is_none());
        assert!(blob_to_upload(&conn, "unknown").unwrap().is_none());
    }

    #[test]
    fn the_plan_after_a_pull_lists_what_to_fetch_and_what_to_delete() {
        let (conn, session, id) = setup();
        let held = add_bytes(&conn, &session, &id, "held.txt", b"held").unwrap();
        mark_uploaded(&conn, &held.id).unwrap();
        // An item pulled from another device refers to a file this device lacks.
        let mut payload = vault::get_item(&conn, &session, &id).unwrap();
        payload.meta_mut().unwrap().attachments.push(AttachmentRef {
            id: "b-remote".to_string(),
            file_name: "remote.pdf".to_string(),
            size: 10,
            mime: String::new(),
        });
        payload.meta_mut().unwrap().attachments.push(AttachmentRef {
            id: "a-remote".to_string(),
            file_name: "another.pdf".to_string(),
            size: 10,
            mime: String::new(),
        });
        vault::save_item(&conn, &session, Some(id.clone()), &payload).unwrap();
        // A file nothing refers to, and one already let go and waiting for the server.
        storage::put_attachment(&conn, "stray", b"stray", ATTACHMENT_SYNCED).unwrap();
        storage::put_attachment(&conn, "gone", b"", ATTACHMENT_PENDING_DELETE).unwrap();

        let plan = plan_after_pull(&conn, &session).unwrap();

        assert_eq!(
            plan.to_download,
            vec!["a-remote".to_string(), "b-remote".to_string()]
        );
        let mut to_delete = plan.to_delete.clone();
        to_delete.sort();
        assert_eq!(to_delete, vec!["gone".to_string(), "stray".to_string()]);
        // Planning let go of the stray file.
        assert_eq!(
            state_in_db(&conn, "stray").as_deref(),
            Some(ATTACHMENT_PENDING_DELETE)
        );
        assert_eq!(
            state_in_db(&conn, &held.id).as_deref(),
            Some(ATTACHMENT_SYNCED)
        );
    }

    #[test]
    fn a_plan_with_nothing_to_do_is_empty() {
        let (conn, session, _id) = setup();
        assert_eq!(
            plan_after_pull(&conn, &session).unwrap(),
            AfterPull::default()
        );
    }

    #[test]
    fn a_released_file_that_is_referred_to_again_is_fetched_and_not_deleted() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        storage::release_attachment(&conn, &reference.id).unwrap();

        let plan = plan_after_pull(&conn, &session).unwrap();
        assert_eq!(plan.to_download, vec![reference.id.clone()]);
        assert!(plan.to_delete.is_empty());
    }

    #[test]
    fn a_downloaded_blob_is_kept_only_if_it_opens_under_its_own_id() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"contents").unwrap();
        let blob = storage::get_attachment(&conn, &reference.id)
            .unwrap()
            .unwrap()
            .data;
        // As if it had not been downloaded yet.
        storage::delete_attachment_for_test(&conn, &reference.id);

        assert!(!store_downloaded(&conn, &session, &reference.id, &[1u8; 64]).unwrap());
        assert!(!store_downloaded(&conn, &session, "another-id", &blob).unwrap());
        assert!(state_in_db(&conn, &reference.id).is_none());
        assert!(state_in_db(&conn, "another-id").is_none());

        assert!(store_downloaded(&conn, &session, &reference.id, &blob).unwrap());
        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_SYNCED)
        );
        assert_eq!(
            &open_bytes(&conn, &session, &id, &reference.id).unwrap()[..],
            b"contents"
        );
    }

    #[test]
    fn a_download_never_overwrites_a_file_this_device_already_holds() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"contents").unwrap();
        let original = storage::get_attachment(&conn, &reference.id)
            .unwrap()
            .unwrap()
            .data;
        // A second blob that also opens under this id (sealed again, other nonce).
        let key = session.vault_key().unwrap();
        let other_seal = crypto::seal_attachment(key, &reference.id, b"contents").unwrap();
        assert_ne!(original, other_seal);

        assert!(store_downloaded(&conn, &session, &reference.id, &other_seal).unwrap());
        let row = storage::get_attachment(&conn, &reference.id)
            .unwrap()
            .unwrap();
        assert_eq!(row.data, original);
        assert_eq!(row.state, ATTACHMENT_PENDING_UPLOAD);
    }

    #[test]
    fn a_file_let_go_can_be_downloaded_again() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"contents").unwrap();
        let blob = storage::get_attachment(&conn, &reference.id)
            .unwrap()
            .unwrap()
            .data;
        storage::release_attachment(&conn, &reference.id).unwrap();

        assert!(store_downloaded(&conn, &session, &reference.id, &blob).unwrap());
        let row = storage::get_attachment(&conn, &reference.id)
            .unwrap()
            .unwrap();
        assert_eq!(row.state, ATTACHMENT_SYNCED);
        assert_eq!(row.data, blob);
    }

    #[test]
    fn finishing_a_delete_removes_only_a_row_still_waiting_for_it() {
        let (conn, session, id) = setup();
        let reference = add_bytes(&conn, &session, &id, "a.txt", b"x").unwrap();
        mark_uploaded(&conn, &reference.id).unwrap();

        // Brought back to life before the server was told: the row stays.
        finish_delete(&conn, &reference.id).unwrap();
        assert_eq!(
            state_in_db(&conn, &reference.id).as_deref(),
            Some(ATTACHMENT_SYNCED)
        );

        storage::release_attachment(&conn, &reference.id).unwrap();
        finish_delete(&conn, &reference.id).unwrap();
        assert!(state_in_db(&conn, &reference.id).is_none());
    }

    #[test]
    fn a_copys_files_are_flagged_to_go_up_again_only_if_they_were_synced() {
        let (conn, session, id) = setup();
        let synced = add_bytes(&conn, &session, &id, "synced.txt", b"s").unwrap();
        let waiting = add_bytes(&conn, &session, &id, "waiting.txt", b"w").unwrap();
        mark_uploaded(&conn, &synced.id).unwrap();
        let payload = vault::get_item(&conn, &session, &id).unwrap();

        mark_for_reupload(&conn, &payload).unwrap();

        assert_eq!(
            state_in_db(&conn, &synced.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );
        assert_eq!(
            state_in_db(&conn, &waiting.id).as_deref(),
            Some(ATTACHMENT_PENDING_UPLOAD)
        );

        // A file this device never had, or already let go of, is left alone.
        storage::release_attachment(&conn, &waiting.id).unwrap();
        mark_for_reupload(&conn, &payload).unwrap();
        assert_eq!(
            state_in_db(&conn, &waiting.id).as_deref(),
            Some(ATTACHMENT_PENDING_DELETE)
        );
    }
}
