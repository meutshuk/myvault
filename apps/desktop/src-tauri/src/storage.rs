use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::Result;

const SCHEMA_VERSION: i64 = 4;

const V1_SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id         TEXT PRIMARY KEY,
  item_type  TEXT NOT NULL,
  ciphertext BLOB NOT NULL,
  nonce      BLOB NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  deleted    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_items_type ON items (item_type, deleted);
";

/// Encrypted attachment blobs, kept exactly as they are uploaded: `nonce || ciphertext`.
/// `state` says where a blob stands with the server. A blob nothing refers to any more
/// is `pending_delete` and its bytes are dropped at once; the row stays until the server
/// has been told.
const ATTACHMENTS_SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS attachments (
  id         TEXT PRIMARY KEY,
  data       BLOB NOT NULL,
  size       INTEGER NOT NULL,
  state      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
";

pub const ATTACHMENT_PENDING_UPLOAD: &str = "pending_upload";
pub const ATTACHMENT_SYNCED: &str = "synced";
pub const ATTACHMENT_PENDING_DELETE: &str = "pending_delete";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttachmentRow {
    pub id: String,
    pub data: Vec<u8>,
    pub size: i64,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemRecord {
    pub id: String,
    pub item_type: String,
    pub ciphertext: Vec<u8>,
    pub nonce: Vec<u8>,
    pub version: i64,
    pub deleted: bool,
    pub dirty: bool,
    pub synced_version: i64,
    pub created_at: String,
    pub updated_at: String,
}

pub fn open(path: &Path) -> Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")?;
    back_up_if_repairing(&conn, path)?;
    migrate(&conn)?;
    Ok(conn)
}

#[cfg(test)]
pub fn open_in_memory() -> Result<Connection> {
    let conn = Connection::open_in_memory()?;
    migrate(&conn)?;
    Ok(conn)
}

pub fn migrate(conn: &Connection) -> Result<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    conn.execute_batch(V1_SCHEMA)?;
    conn.execute_batch(ATTACHMENTS_SCHEMA)?;
    ensure_column(conn, "items", "dirty", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_column(
        conn,
        "items",
        "synced_version",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    if version < SCHEMA_VERSION {
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    }
    Ok(())
}

fn table_exists(conn: &Connection, table: &str) -> Result<bool> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            params![table],
            |row| row.get(0),
        )
        .optional()?;
    Ok(found.is_some())
}

fn back_up_if_repairing(conn: &Connection, path: &Path) -> Result<()> {
    if table_exists(conn, "meta")? && table_exists(conn, "items")? {
        return Ok(());
    }
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(FULL);");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let mut backup = path.to_path_buf().into_os_string();
    backup.push(format!(".repaired-{stamp}.bak"));
    let _ = std::fs::copy(path, std::path::PathBuf::from(backup));
    Ok(())
}

fn column_exists(conn: &Connection, table: &str, column: &str) -> Result<bool> {
    let mut statement = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names: Vec<String> = statement
        .query_map([], |row| row.get(1))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(names.iter().any(|name| name == column))
}

fn ensure_column(conn: &Connection, table: &str, column: &str, declaration: &str) -> Result<()> {
    if !column_exists(conn, table, column)? {
        conn.execute_batch(&format!(
            "ALTER TABLE {table} ADD COLUMN {column} {declaration};"
        ))?;
    }
    Ok(())
}

pub fn get_meta(conn: &Connection, key: &str) -> Result<Option<String>> {
    let value = conn
        .query_row(
            "SELECT value FROM meta WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(value)
}

pub fn delete_meta(conn: &Connection, key: &str) -> Result<()> {
    conn.execute("DELETE FROM meta WHERE key = ?1", params![key])?;
    Ok(())
}

pub fn set_meta(conn: &Connection, key: &str, value: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn reset(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "DELETE FROM items;
         DELETE FROM attachments;
         DELETE FROM meta WHERE key NOT IN ('last_email', 'auto_lock_secs', 'auto_sync_secs');",
    )?;
    Ok(())
}

pub fn upsert_item(conn: &Connection, record: &ItemRecord) -> Result<()> {
    conn.execute(
        "INSERT INTO items (id, item_type, ciphertext, nonce, version, deleted, dirty, synced_version, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET
           item_type  = excluded.item_type,
           ciphertext = excluded.ciphertext,
           nonce      = excluded.nonce,
           version    = excluded.version,
           deleted    = excluded.deleted,
           dirty      = excluded.dirty,
           synced_version = excluded.synced_version,
           updated_at = excluded.updated_at",
        params![
            record.id,
            record.item_type,
            record.ciphertext,
            record.nonce,
            record.version,
            record.deleted,
            record.dirty,
            record.synced_version,
            record.created_at,
            record.updated_at,
        ],
    )?;
    Ok(())
}

pub fn get_item(conn: &Connection, id: &str) -> Result<Option<ItemRecord>> {
    let record = conn
        .query_row(
            "SELECT id, item_type, ciphertext, nonce, version, deleted, dirty, synced_version, created_at, updated_at
             FROM items WHERE id = ?1",
            params![id],
            map_record,
        )
        .optional()?;
    Ok(record)
}

pub fn list_items(conn: &Connection, include_deleted: bool) -> Result<Vec<ItemRecord>> {
    let sql = if include_deleted {
        "SELECT id, item_type, ciphertext, nonce, version, deleted, dirty, synced_version, created_at, updated_at
         FROM items ORDER BY updated_at DESC"
    } else {
        "SELECT id, item_type, ciphertext, nonce, version, deleted, dirty, synced_version, created_at, updated_at
         FROM items WHERE deleted = 0 ORDER BY updated_at DESC"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], map_record)?;
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub fn list_dirty_items(conn: &Connection) -> Result<Vec<ItemRecord>> {
    let mut stmt = conn.prepare(
        "SELECT id, item_type, ciphertext, nonce, version, deleted, dirty, synced_version, created_at, updated_at
         FROM items WHERE dirty = 1 ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map([], map_record)?;
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub fn count_dirty_items(conn: &Connection) -> Result<usize> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM items WHERE dirty = 1", [], |row| {
        row.get(0)
    })?;
    Ok(usize::try_from(count).unwrap_or(0))
}

/// The server took `sent` and gave it this version. If the item was changed again while it
/// was on its way, that newer change stays queued, now on top of the version just stored.
pub fn mark_synced(
    conn: &Connection,
    sent: &ItemRecord,
    version: i64,
    updated_at: &str,
) -> Result<()> {
    // Every save encrypts with a new nonce, and a delete only sets the flag.
    let unchanged = get_item(conn, &sent.id)?
        .is_some_and(|now| now.nonce == sent.nonce && now.deleted == sent.deleted);
    if unchanged {
        conn.execute(
            "UPDATE items SET dirty = 0, version = ?2, synced_version = ?2, updated_at = ?3 WHERE id = ?1",
            params![sent.id, version, updated_at],
        )?;
    } else {
        conn.execute(
            "UPDATE items SET synced_version = ?2 WHERE id = ?1",
            params![sent.id, version],
        )?;
    }
    Ok(())
}

/// Stores a blob, replacing one with the same id.
pub fn put_attachment(conn: &Connection, id: &str, data: &[u8], state: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO attachments (id, data, size, state) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET
           data = excluded.data, size = excluded.size, state = excluded.state",
        params![
            id,
            data,
            i64::try_from(data.len()).unwrap_or(i64::MAX),
            state
        ],
    )?;
    Ok(())
}

pub fn get_attachment(conn: &Connection, id: &str) -> Result<Option<AttachmentRow>> {
    let row = conn
        .query_row(
            "SELECT id, data, size, state FROM attachments WHERE id = ?1",
            params![id],
            |row| {
                Ok(AttachmentRow {
                    id: row.get(0)?,
                    data: row.get(1)?,
                    size: row.get(2)?,
                    state: row.get(3)?,
                })
            },
        )
        .optional()?;
    Ok(row)
}

/// `(id, state)` of every blob row, without the bytes.
pub fn list_attachment_states(conn: &Connection) -> Result<Vec<(String, String)>> {
    let mut statement =
        conn.prepare("SELECT id, state FROM attachments ORDER BY created_at, id")?;
    let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    let mut states = Vec::new();
    for row in rows {
        states.push(row?);
    }
    Ok(states)
}

/// Nothing refers to this blob any more: drop its bytes now and remember to tell the
/// server. The row stays (as `pending_delete`) until that is done.
pub fn list_attachment_ids_in_state(conn: &Connection, state: &str) -> Result<Vec<String>> {
    let mut statement =
        conn.prepare("SELECT id FROM attachments WHERE state = ?1 ORDER BY created_at, id")?;
    let rows = statement.query_map(params![state], |row| row.get(0))?;
    let mut ids = Vec::new();
    for row in rows {
        ids.push(row?);
    }
    Ok(ids)
}

pub fn count_attachments_in_state(conn: &Connection, state: &str) -> Result<usize> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM attachments WHERE state = ?1",
        params![state],
        |row| row.get(0),
    )?;
    Ok(usize::try_from(count).unwrap_or(0))
}

/// The server has the blob. Only a blob still waiting to upload becomes `synced`: if it
/// was released while the upload was in flight, it stays `pending_delete` so the server
/// copy is removed too.
pub fn mark_attachment_uploaded(conn: &Connection, id: &str) -> Result<()> {
    conn.execute(
        "UPDATE attachments SET state = ?2 WHERE id = ?1 AND state = ?3",
        params![id, ATTACHMENT_SYNCED, ATTACHMENT_PENDING_UPLOAD],
    )?;
    Ok(())
}

/// A blob the server may no longer have (another device deleted it) goes up again.
pub fn mark_attachment_for_upload(conn: &Connection, id: &str) -> Result<()> {
    conn.execute(
        "UPDATE attachments SET state = ?2 WHERE id = ?1 AND state = ?3",
        params![id, ATTACHMENT_PENDING_UPLOAD, ATTACHMENT_SYNCED],
    )?;
    Ok(())
}

/// The server has been told to delete the blob. A row that was brought back to life in
/// the meantime (downloaded again, say) is left alone.
pub fn finish_attachment_delete(conn: &Connection, id: &str) -> Result<()> {
    conn.execute(
        "DELETE FROM attachments WHERE id = ?1 AND state = ?2",
        params![id, ATTACHMENT_PENDING_DELETE],
    )?;
    Ok(())
}

/// Forgets a blob outright, as if it had never been stored or downloaded.
#[cfg(test)]
pub fn delete_attachment_for_test(conn: &Connection, id: &str) {
    conn.execute("DELETE FROM attachments WHERE id = ?1", params![id])
        .unwrap();
}

pub fn release_attachment(conn: &Connection, id: &str) -> Result<()> {
    conn.execute(
        "UPDATE attachments SET data = x'', state = ?2 WHERE id = ?1",
        params![id, ATTACHMENT_PENDING_DELETE],
    )?;
    Ok(())
}

pub fn now(conn: &Connection) -> Result<String> {
    let value = conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |row| {
        row.get(0)
    })?;
    Ok(value)
}

/// A stored or server timestamp in Unix seconds, `None` if it is not one.
pub fn unix_time(conn: &Connection, timestamp: &str) -> Result<Option<u64>> {
    let seconds: Option<i64> =
        conn.query_row("SELECT unixepoch(?1)", params![timestamp], |row| row.get(0))?;
    Ok(seconds.and_then(|seconds| u64::try_from(seconds).ok()))
}

fn map_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<ItemRecord> {
    Ok(ItemRecord {
        id: row.get(0)?,
        item_type: row.get(1)?,
        ciphertext: row.get(2)?,
        nonce: row.get(3)?,
        version: row.get(4)?,
        deleted: row.get::<_, i64>(5)? != 0,
        dirty: row.get::<_, i64>(6)? != 0,
        synced_version: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(id: &str, item_type: &str, version: i64) -> ItemRecord {
        ItemRecord {
            id: id.to_string(),
            item_type: item_type.to_string(),
            ciphertext: vec![1, 2, 3],
            nonce: vec![0; 12],
            version,
            deleted: false,
            dirty: false,
            synced_version: 0,
            created_at: "2026-01-01T00:00:00.000Z".to_string(),
            updated_at: "2026-01-01T00:00:00.000Z".to_string(),
        }
    }

    fn with_suffix(path: &Path, suffix: &str) -> std::path::PathBuf {
        let mut value = path.to_path_buf().into_os_string();
        value.push(suffix);
        std::path::PathBuf::from(value)
    }

    fn temp_db_path(name: &str) -> std::path::PathBuf {
        let mut path = std::env::temp_dir();
        path.push(format!("myvault-test-{}-{name}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(with_suffix(&path, "-wal"));
        let _ = std::fs::remove_file(with_suffix(&path, "-shm"));
        path
    }

    fn cleanup_db(path: &Path) {
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_file(with_suffix(path, "-wal"));
        let _ = std::fs::remove_file(with_suffix(path, "-shm"));
        let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
            return;
        };
        let prefix = name.to_string_lossy().to_string();
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                if entry.file_name().to_string_lossy().starts_with(&prefix) {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
    }

    #[test]
    fn dirty_items_track_pending_sync() {
        let conn = open_in_memory().unwrap();
        let mut pending = record("id-1", "login", 1);
        pending.dirty = true;
        upsert_item(&conn, &pending).unwrap();
        upsert_item(&conn, &record("id-2", "note", 1)).unwrap();

        let dirty = list_dirty_items(&conn).unwrap();
        assert_eq!(dirty.len(), 1);
        assert_eq!(dirty[0].id, "id-1");
        assert_eq!(count_dirty_items(&conn).unwrap(), 1);

        mark_synced(&conn, &pending, 4, "2026-02-02T00:00:00.000Z").unwrap();
        assert!(list_dirty_items(&conn).unwrap().is_empty());
        assert_eq!(count_dirty_items(&conn).unwrap(), 0);

        let synced = get_item(&conn, "id-1").unwrap().unwrap();
        assert_eq!(synced.version, 4);
        assert_eq!(synced.updated_at, "2026-02-02T00:00:00.000Z");
        assert!(!synced.dirty);
    }

    #[test]
    fn a_change_made_while_the_item_was_being_sent_stays_queued() {
        for deleted in [false, true] {
            let conn = open_in_memory().unwrap();
            let mut sent = record("id-1", "login", 1);
            sent.dirty = true;
            upsert_item(&conn, &sent).unwrap();
            let mut newer = sent.clone();
            newer.version = 2;
            newer.deleted = deleted;
            if !deleted {
                newer.nonce = vec![9; 12];
            }
            upsert_item(&conn, &newer).unwrap();

            mark_synced(&conn, &sent, 1, "2026-02-02T00:00:00.000Z").unwrap();

            let stored = get_item(&conn, "id-1").unwrap().unwrap();
            assert!(stored.dirty, "the newer change still has to go up");
            assert_eq!(stored.deleted, deleted);
            assert_eq!(stored.synced_version, 1, "based on what the server has");
        }
    }

    #[test]
    fn migration_is_idempotent() {
        let conn = open_in_memory().unwrap();
        migrate(&conn).unwrap();
        migrate(&conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
    }

    #[test]
    fn a_version_3_database_gains_the_attachments_table_and_keeps_its_items() {
        let conn = open_in_memory().unwrap();
        upsert_item(&conn, &record("id-1", "login", 1)).unwrap();
        conn.execute_batch("DROP TABLE attachments;").unwrap();
        conn.pragma_update(None, "user_version", 3).unwrap();
        assert!(!table_exists(&conn, "attachments").unwrap());

        migrate(&conn).unwrap();

        assert!(table_exists(&conn, "attachments").unwrap());
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 4);
        assert!(get_item(&conn, "id-1").unwrap().is_some());
    }

    #[test]
    fn a_blob_is_stored_and_read_back_byte_for_byte() {
        let conn = open_in_memory().unwrap();
        let blob: Vec<u8> = (0..=255).collect();
        put_attachment(&conn, "a1", &blob, ATTACHMENT_PENDING_UPLOAD).unwrap();

        let row = get_attachment(&conn, "a1").unwrap().unwrap();
        assert_eq!(row.data, blob);
        assert_eq!(row.size, 256);
        assert_eq!(row.state, ATTACHMENT_PENDING_UPLOAD);
        assert!(get_attachment(&conn, "other").unwrap().is_none());

        // Storing the same id again replaces it.
        put_attachment(&conn, "a1", b"new", ATTACHMENT_SYNCED).unwrap();
        let row = get_attachment(&conn, "a1").unwrap().unwrap();
        assert_eq!((row.data.as_slice(), row.size), (&b"new"[..], 3));
        assert_eq!(row.state, ATTACHMENT_SYNCED);
    }

    #[test]
    fn releasing_a_blob_drops_its_bytes_but_keeps_the_row_to_tell_the_server() {
        let conn = open_in_memory().unwrap();
        put_attachment(&conn, "a1", &[7u8; 1000], ATTACHMENT_SYNCED).unwrap();
        release_attachment(&conn, "a1").unwrap();

        let row = get_attachment(&conn, "a1").unwrap().unwrap();
        assert!(row.data.is_empty());
        assert_eq!(row.state, ATTACHMENT_PENDING_DELETE);
        assert_eq!(
            list_attachment_states(&conn).unwrap(),
            vec![("a1".to_string(), ATTACHMENT_PENDING_DELETE.to_string())]
        );
    }

    #[test]
    fn migrating_a_stale_v2_database_adds_the_missing_column() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE items (
               id TEXT PRIMARY KEY,
               item_type TEXT NOT NULL,
               ciphertext BLOB NOT NULL,
               nonce BLOB NOT NULL,
               version INTEGER NOT NULL DEFAULT 1,
               deleted INTEGER NOT NULL DEFAULT 0,
               created_at TEXT NOT NULL DEFAULT '',
               updated_at TEXT NOT NULL DEFAULT '',
               dirty INTEGER NOT NULL DEFAULT 0
             );
             PRAGMA user_version = 2;",
        )
        .unwrap();

        migrate(&conn).unwrap();

        assert!(column_exists(&conn, "items", "synced_version").unwrap());
        assert!(column_exists(&conn, "items", "dirty").unwrap());
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);

        upsert_item(&conn, &record("id-1", "login", 1)).unwrap();
        assert!(get_item(&conn, "id-1").unwrap().is_some());
    }

    #[test]
    fn a_dropped_items_table_is_recreated_by_migrate() {
        let conn = open_in_memory().unwrap();
        set_meta(&conn, "kdf_params", "kept").unwrap();
        conn.execute_batch("DROP TABLE items;").unwrap();

        migrate(&conn).unwrap();

        assert!(table_exists(&conn, "items").unwrap());
        assert_eq!(
            get_meta(&conn, "kdf_params").unwrap().as_deref(),
            Some("kept")
        );
    }

    #[test]
    fn a_dropped_meta_table_is_recreated_by_migrate() {
        let conn = open_in_memory().unwrap();
        upsert_item(&conn, &record("id-1", "login", 1)).unwrap();
        conn.execute_batch("DROP TABLE meta;").unwrap();

        migrate(&conn).unwrap();

        assert!(table_exists(&conn, "meta").unwrap());
        assert!(get_item(&conn, "id-1").unwrap().is_some());
    }

    #[test]
    fn opening_a_damaged_database_keeps_a_backup() {
        let path = temp_db_path("backup");
        {
            let conn = open(&path).unwrap();
            set_meta(&conn, "kdf_params", "kept").unwrap();
            conn.execute_batch("DROP TABLE items;").unwrap();
        }

        let conn = open(&path).unwrap();
        assert!(table_exists(&conn, "items").unwrap());
        assert_eq!(
            get_meta(&conn, "kdf_params").unwrap().as_deref(),
            Some("kept")
        );

        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let backups = std::fs::read_dir(path.parent().unwrap())
            .unwrap()
            .flatten()
            .filter(|entry| {
                let entry_name = entry.file_name().to_string_lossy().to_string();
                entry_name.starts_with(&name) && entry_name.contains(".repaired-")
            })
            .count();
        assert!(backups >= 1);

        drop(conn);
        cleanup_db(&path);
    }

    #[test]
    fn database_errors_include_the_sqlite_cause() {
        use crate::error::AppError;
        let conn = open_in_memory().unwrap();
        let error: AppError = conn
            .execute_batch("SELECT * FROM missing_table;")
            .unwrap_err()
            .into();
        assert!(error.to_string().contains("no such table"));
    }

    #[test]
    fn meta_roundtrip_and_overwrite() {
        let conn = open_in_memory().unwrap();
        assert_eq!(get_meta(&conn, "kdf_params").unwrap(), None);
        set_meta(&conn, "kdf_params", "{\"version\":1}").unwrap();
        assert_eq!(
            get_meta(&conn, "kdf_params").unwrap().as_deref(),
            Some("{\"version\":1}")
        );
        set_meta(&conn, "kdf_params", "{\"version\":2}").unwrap();
        assert_eq!(
            get_meta(&conn, "kdf_params").unwrap().as_deref(),
            Some("{\"version\":2}")
        );
    }

    #[test]
    fn item_upsert_inserts_and_updates() {
        let conn = open_in_memory().unwrap();
        upsert_item(&conn, &record("id-1", "login", 1)).unwrap();
        let stored = get_item(&conn, "id-1").unwrap().unwrap();
        assert_eq!(stored.version, 1);

        let mut updated = record("id-1", "login", 2);
        updated.ciphertext = vec![9, 9, 9];
        upsert_item(&conn, &updated).unwrap();

        let stored = get_item(&conn, "id-1").unwrap().unwrap();
        assert_eq!(stored.version, 2);
        assert_eq!(stored.ciphertext, vec![9, 9, 9]);
        assert_eq!(list_items(&conn, false).unwrap().len(), 1);
    }

    #[test]
    fn get_missing_item_returns_none() {
        let conn = open_in_memory().unwrap();
        assert!(get_item(&conn, "missing").unwrap().is_none());
    }

    #[test]
    fn deleted_items_are_excluded_by_default() {
        let conn = open_in_memory().unwrap();
        upsert_item(&conn, &record("id-1", "login", 1)).unwrap();
        let mut tombstone = record("id-2", "login", 2);
        tombstone.deleted = true;
        upsert_item(&conn, &tombstone).unwrap();

        assert_eq!(list_items(&conn, false).unwrap().len(), 1);
        assert_eq!(list_items(&conn, true).unwrap().len(), 2);
    }

    #[test]
    fn reset_clears_items_and_credentials_but_preserves_last_email_and_settings() {
        let conn = open_in_memory().unwrap();
        upsert_item(&conn, &record("id-1", "login", 1)).unwrap();
        set_meta(&conn, "kdf_params", "{\"version\":1}").unwrap();
        set_meta(
            &conn,
            "wrapped_vault_key",
            "{\"nonce\":[],\"ciphertext\":[]}",
        )
        .unwrap();
        set_meta(&conn, "sync_email", "user@example.com").unwrap();
        set_meta(&conn, "last_email", "user@example.com").unwrap();
        set_meta(&conn, "auto_lock_secs", "120").unwrap();

        reset(&conn).unwrap();

        assert_eq!(list_items(&conn, true).unwrap().len(), 0);
        assert!(get_meta(&conn, "kdf_params").unwrap().is_none());
        assert!(get_meta(&conn, "wrapped_vault_key").unwrap().is_none());
        assert!(get_meta(&conn, "sync_email").unwrap().is_none());
        assert_eq!(
            get_meta(&conn, "last_email").unwrap().as_deref(),
            Some("user@example.com")
        );
        assert_eq!(
            get_meta(&conn, "auto_lock_secs").unwrap().as_deref(),
            Some("120")
        );
    }
}
