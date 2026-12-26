//! The trash. An item in it is an ordinary item with `trashed_at` set inside its encrypted
//! payload, so it syncs and keeps its files, and the server cannot tell. Everything that
//! lists or uses items leaves it out (`vault::list_items`, `vault::get_live_item`).

use rusqlite::Connection;
use serde::Serialize;

use crate::error::{AppError, Result};
use crate::storage::{self, ItemRecord};
use crate::vault::{self, ItemIndexEntry, ItemPayload, SshAuth, VaultSession};
use myvault_core::item;
use myvault_core::trash::{days_left, KEEP_DAYS};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TrashEntry {
    #[serde(flatten)]
    pub item: ItemIndexEntry,
    /// Unix seconds.
    pub trashed_at: u64,
    /// Days until it is removed for good.
    pub days_left: u32,
}

/// An SSH host that signs in with a login or key of the vault.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct HostRef {
    pub id: String,
    pub name: String,
}

/// What is in the trash, last changed first. `now` is Unix seconds.
pub fn list(conn: &Connection, session: &VaultSession, now: u64) -> Result<Vec<TrashEntry>> {
    let mut entries = Vec::new();
    vault::for_each_item(conn, session, vault::not_a_folder, |record, payload| {
        if let Some(trashed_at) = payload.meta().trashed_at {
            entries.push(TrashEntry {
                item: vault::index_entry(record, &payload),
                trashed_at,
                days_left: days_left_of(conn, record, now)?,
            });
        }
        Ok(())
    })?;
    Ok(entries)
}

/// Counted from the record's own time, which for a synced item is the server's: a device
/// whose clock was wrong when the item was trashed does not change when it goes.
fn days_left_of(conn: &Connection, record: &ItemRecord, now: u64) -> Result<u32> {
    Ok(storage::unix_time(conn, &record.updated_at)?
        .map_or(KEEP_DAYS, |since| days_left(since, now)))
}

pub fn put(conn: &Connection, session: &VaultSession, id: &str, now: u64) -> Result<()> {
    vault::rewrite_item(conn, session, id, |json| item::trash_item_json(json, now))
}

pub fn restore(conn: &Connection, session: &VaultSession, id: &str) -> Result<()> {
    find(conn, session, id)?;
    vault::rewrite_item(conn, session, id, item::restore_item_json)
}

/// The record of an item that is in the trash.
fn find(conn: &Connection, session: &VaultSession, id: &str) -> Result<ItemRecord> {
    let record = storage::get_item(conn, id)?
        .filter(|record| !record.deleted)
        .ok_or(AppError::ItemNotFound)?;
    if !holds(session, &record)? {
        return Err(AppError::ItemNotFound);
    }
    Ok(record)
}

/// Whether a live record is in the trash.
pub fn holds(session: &VaultSession, record: &ItemRecord) -> Result<bool> {
    let plaintext = vault::decrypt_plaintext(session.vault_key()?, record)?;
    Ok(item::is_trashed(&plaintext)?)
}

/// Deletes an item for good. Only one that is in the trash.
pub fn delete_forever(conn: &Connection, session: &VaultSession, id: &str) -> Result<()> {
    vault::store_tombstone(conn, find(conn, session, id)?)?;
    vault::release_files(conn, session);
    Ok(())
}

/// Deletes everything in the trash for good. Returns how many items that was.
pub fn empty(conn: &Connection, session: &VaultSession) -> Result<usize> {
    delete_where(conn, session, |_| Ok(true))
}

/// Deletes for good what has been in the trash for 30 days, by the server's clock.
///
/// Only items the server has: their time is the server's, so no device's clock takes part.
/// One that is waiting to be sent is looked at again after that.
pub fn purge(conn: &Connection, session: &VaultSession, server_now: u64) -> Result<usize> {
    delete_where(conn, session, |record| {
        Ok(!record.dirty && days_left_of(conn, record, server_now)? == 0)
    })
}

/// The same for a vault without an account, which has only this device's clock.
pub fn purge_local(conn: &Connection, session: &VaultSession, now: u64) -> Result<usize> {
    delete_where(conn, session, |record| {
        Ok(days_left_of(conn, record, now)? == 0)
    })
}

fn delete_where(
    conn: &Connection,
    session: &VaultSession,
    due: impl Fn(&ItemRecord) -> Result<bool>,
) -> Result<usize> {
    let transaction = conn.unchecked_transaction()?;
    let mut deleted = 0;
    for record in storage::list_items(conn, false)? {
        let trashed = match holds(session, &record) {
            Ok(trashed) => trashed,
            // Not readable: leave it for whoever can read it.
            Err(AppError::Decryption | AppError::InvalidInput) => false,
            Err(error) => return Err(error),
        };
        if trashed && due(&record)? {
            vault::store_tombstone(conn, record)?;
            deleted += 1;
        }
    }
    if deleted > 0 {
        vault::release_files(conn, session);
    }
    transaction.commit()?;
    Ok(deleted)
}

/// The hosts that would stop connecting without this login or key.
pub fn hosts_using(conn: &Connection, session: &VaultSession, id: &str) -> Result<Vec<HostRef>> {
    let mut hosts = Vec::new();
    let host = |kind: &str| kind == item::ITEM_TYPE_SSH_HOST;
    vault::for_each_item(conn, session, host, |record, payload| {
        if let ItemPayload::SshHost { name, auth, .. } = &payload {
            let (SshAuth::Key { key_item_id: used }
            | SshAuth::Password {
                login_item_id: used,
            }) = auth;
            if used == id && !vault::in_trash(&payload) {
                hosts.push(HostRef {
                    id: record.id.clone(),
                    name: name.clone(),
                });
            }
        }
        Ok(())
    })?;
    Ok(hosts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attachments;
    use crate::commands::test_support::{login_item, new_device, save};
    use crate::crypto::SCHEMA_VERSION;
    use crate::state::AppState;

    const NOW: u64 = 1_800_000_000;
    const DAY: u64 = 86_400;

    fn names(state: &AppState) -> Vec<String> {
        let mut names: Vec<String> = vault::list_items(&state.db(), &state.vault())
            .unwrap()
            .into_iter()
            .map(|entry| entry.name)
            .collect();
        names.sort();
        names
    }

    fn trashed(state: &AppState) -> Vec<String> {
        list(&state.db(), &state.vault(), NOW)
            .unwrap()
            .into_iter()
            .map(|entry| entry.item.name)
            .collect()
    }

    fn trash(state: &AppState, id: &str) {
        put(&state.db(), &state.vault(), id, NOW).unwrap();
    }

    fn json(state: &AppState, id: &str) -> serde_json::Value {
        let record = storage::get_item(&state.db(), id).unwrap().unwrap();
        let session = state.vault();
        let plain = vault::decrypt_plaintext(session.vault_key().unwrap(), &record).unwrap();
        serde_json::from_slice(&plain).unwrap()
    }

    /// Sets when the stored item last changed, as the server would after a push.
    fn stamp(state: &AppState, id: &str, updated_at: &str, dirty: bool) {
        let mut record = storage::get_item(&state.db(), id).unwrap().unwrap();
        record.updated_at = updated_at.to_string();
        record.dirty = dirty;
        storage::upsert_item(&state.db(), &record).unwrap();
    }

    #[test]
    fn a_trashed_item_leaves_the_lists_and_comes_back_as_it_was() {
        let state = new_device();
        let id = save(&state, "GitHub");
        save(&state, "Kept");
        vault::set_favorite(&state.db(), &state.vault(), &id, true).unwrap();
        let before = json(&state, &id);

        trash(&state, &id);
        assert_eq!(names(&state), ["Kept"]);
        let logins = || {
            vault::list_logins(&state.db(), &state.vault())
                .unwrap()
                .len()
        };
        assert_eq!(logins(), 1, "autofill does not offer it");
        let entries = list(&state.db(), &state.vault(), NOW).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!((entries[0].trashed_at, &entries[0].item.id), (NOW, &id));

        restore(&state.db(), &state.vault(), &id).unwrap();
        assert_eq!(names(&state), ["GitHub", "Kept"]);
        assert!(trashed(&state).is_empty());
        assert_eq!(json(&state, &id), before);
    }

    #[test]
    fn a_trashed_item_can_be_looked_at_but_not_used_or_changed() {
        let state = new_device();
        let id = save(&state, "GitHub");
        trash(&state, &id);
        let (conn, session) = (state.db(), state.vault());

        assert!(vault::item_for_display(&conn, &session, &id).is_ok());
        for refused in [
            vault::get_live_item(&conn, &session, &id).map(|_| ()),
            vault::set_favorite(&conn, &session, &id, true),
            vault::clear_old_passwords(&conn, &session, &id),
            attachments::check_can_add(&conn, &session, &id),
        ] {
            assert!(matches!(refused, Err(AppError::ItemNotFound)));
        }
    }

    #[test]
    fn only_items_in_the_trash_can_be_deleted_for_good() {
        let state = new_device();
        let (a, b, c) = (save(&state, "A"), save(&state, "B"), save(&state, "C"));
        {
            let (conn, session) = (state.db(), state.vault());
            for id in [a.as_str(), "missing"] {
                for refused in [
                    delete_forever(&conn, &session, id),
                    restore(&conn, &session, id),
                ] {
                    assert!(matches!(refused, Err(AppError::ItemNotFound)));
                }
            }
        }
        trash(&state, &a);
        trash(&state, &b);
        delete_forever(&state.db(), &state.vault(), &a).unwrap();
        assert_eq!(trashed(&state), ["B"]);
        assert_eq!(empty(&state.db(), &state.vault()).unwrap(), 1);
        assert_eq!(empty(&state.db(), &state.vault()).unwrap(), 0);

        assert_eq!(names(&state), ["C"]);
        assert!(!storage::get_item(&state.db(), &c).unwrap().unwrap().deleted);
        for gone in [a, b] {
            let record = storage::get_item(&state.db(), &gone).unwrap().unwrap();
            assert!(record.deleted && record.dirty, "the delete still syncs");
        }
    }

    #[test]
    fn files_stay_until_the_item_is_deleted_for_good() {
        let state = new_device();
        let id = save(&state, "GitHub");
        let file = attachments::add_bytes(&state.db(), &state.vault(), &id, "a.txt", b"hello")
            .unwrap()
            .id;
        let state_of_file = || {
            storage::get_attachment(&state.db(), &file)
                .unwrap()
                .map(|row| row.state)
        };

        trash(&state, &id);
        attachments::sweep(&state.db(), &state.vault()).unwrap();
        assert_eq!(state_of_file().as_deref(), Some("pending_upload"));
        let bytes = attachments::open_bytes(&state.db(), &state.vault(), &id, &file).unwrap();
        assert_eq!(&bytes[..], b"hello");

        delete_forever(&state.db(), &state.vault(), &id).unwrap();
        assert_ne!(state_of_file().as_deref(), Some("pending_upload"));
    }

    #[test]
    fn a_folder_cannot_go_to_the_trash_and_deleting_one_reaches_into_it() {
        let state = new_device();
        let folder = vault::save_folder(&state.db(), &state.vault(), None, "Work").unwrap();
        assert!(put(&state.db(), &state.vault(), &folder, NOW).is_err());

        let id = save(&state, "GitHub");
        vault::set_folder(&state.db(), &state.vault(), &id, Some(folder.clone())).unwrap();
        trash(&state, &id);
        vault::delete_folder(&state.db(), &state.vault(), &folder).unwrap();
        assert_eq!(trashed(&state), ["GitHub"], "still in the trash");
        assert_eq!(json(&state, &id)["folder_id"], serde_json::Value::Null);
    }

    #[test]
    fn the_thirty_days_run_from_the_time_on_the_record_not_from_the_trash_date() {
        let state = new_device();
        let (synced, waiting) = (save(&state, "Synced"), save(&state, "Waiting"));
        for id in [&synced, &waiting] {
            put(&state.db(), &state.vault(), id, 0).unwrap(); // a clock stuck in 1970
        }
        // 2027-01-15T08:00:00Z, in the two forms a server may send.
        stamp(&state, &synced, "2027-01-15T08:00:00.123456+00:00", false);
        stamp(&state, &waiting, "2027-01-15T08:00:00.123Z", true);

        let entries = list(&state.db(), &state.vault(), NOW + 9 * DAY).unwrap();
        assert!(entries.iter().all(|entry| entry.days_left == 21));

        let purge_at = |now| purge(&state.db(), &state.vault(), now).unwrap();
        assert_eq!(purge_at(NOW + 30 * DAY - 1), 0);
        assert_eq!(purge_at(NOW + 30 * DAY), 1);
        assert_eq!(trashed(&state), ["Waiting"], "not sent yet, so not counted");

        assert_eq!(
            purge_local(&state.db(), &state.vault(), NOW + 30 * DAY).unwrap(),
            1
        );
        assert!(trashed(&state).is_empty());
    }

    #[test]
    fn an_item_that_cannot_be_read_does_not_keep_the_trash_from_emptying() {
        let state = new_device();
        let (damaged, id) = (save(&state, "Damaged"), save(&state, "GitHub"));
        trash(&state, &id);
        let mut record = storage::get_item(&state.db(), &damaged).unwrap().unwrap();
        record.ciphertext[0] ^= 1;
        storage::upsert_item(&state.db(), &record).unwrap();

        assert_eq!(empty(&state.db(), &state.vault()).unwrap(), 1);
        assert!(
            !storage::get_item(&state.db(), &damaged)
                .unwrap()
                .unwrap()
                .deleted
        );
        state.vault().lock();
        assert!(matches!(
            empty(&state.db(), &state.vault()),
            Err(AppError::Locked)
        ));
    }

    #[test]
    fn the_hosts_that_need_a_login_are_named() {
        let state = new_device();
        let (login, other) = (save(&state, "Server login"), save(&state, "Other"));
        let host = |name: &str, auth: SshAuth| ItemPayload::SshHost {
            schema_version: SCHEMA_VERSION,
            name: name.into(),
            hostname: "10.0.0.5".into(),
            port: 22,
            username: "deploy".into(),
            auth,
            host_keys: Vec::new(),
            notes: String::new(),
            meta: Default::default(),
        };
        let by_login = |id: &str| SshAuth::Password {
            login_item_id: id.into(),
        };
        let save_host =
            |payload| vault::save_item(&state.db(), &state.vault(), None, &payload).unwrap();
        let prod = save_host(host("prod", by_login(&login)));
        let old = save_host(host("old", by_login(&login)));
        save_host(host(
            "key",
            SshAuth::Key {
                key_item_id: "some-key".into(),
            },
        ));
        trash(&state, &old);

        let using = |id: &str| hosts_using(&state.db(), &state.vault(), id).unwrap();
        assert_eq!(
            using(&login),
            [HostRef {
                id: prod,
                name: "prod".into()
            }]
        );
        assert!(using(&other).is_empty());
        assert_eq!(using("some-key").len(), 1);
    }

    #[test]
    fn the_trash_list_holds_no_secrets() {
        let state = new_device();
        let mut login = login_item("GitHub");
        if let ItemPayload::Login { password, .. } = &mut login {
            *password = "hunter2-hunter2".into();
        }
        let id = vault::save_item(&state.db(), &state.vault(), None, &login).unwrap();
        trash(&state, &id);
        let sent = serde_json::to_string(&list(&state.db(), &state.vault(), NOW).unwrap()).unwrap();
        assert!(sent.contains("GitHub") && sent.contains("days_left"));
        assert!(!sent.contains("hunter2"));
    }
}
