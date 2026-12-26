# MyVault - Database Schema

**Status:** local `meta` and `items` are implemented (Phase 1), including `ssh_key`
and `ssh_host` payloads (Phase 2), plus dirty/synced tracking for push (Phase 3).
The PostgreSQL schema below is implemented in Phase 3 via an Alembic migration
(`apps/server/migrations`). Trusted SSH host keys live inside the `ssh_host` item
(`host_keys`), so there is no separate `known_hosts` table. This document is the
contract; migrations must match it or update it first.

## Rules

- **No plaintext secret columns, ever.** Names, usernames, hostnames, URLs,
  notes, keys, and passwords live inside encrypted payloads.
- Structural columns only: ids, types, versions, timestamps, tombstones,
  and ciphertext envelopes (`ciphertext`, `nonce`).
- Every payload format carries `schema_version` (bound in the AAD).
- Deletes are tombstones so they propagate through sync.

## Local (SQLite, Phase 1)

```sql
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,          -- 'kdf_params', 'schema_version', 'sync_cursor', ...
  value TEXT NOT NULL
);

CREATE TABLE items (
  id         TEXT PRIMARY KEY,     -- UUIDv4 (client-generated)
  item_type  TEXT NOT NULL,        -- 'login' | 'note' | 'ssh_key' | 'ssh_host'
  ciphertext BLOB NOT NULL,
  nonce      BLOB NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  deleted    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_items_type ON items (item_type, deleted);

-- Phase 5 (local schema version 4): encrypted attachment blobs.
CREATE TABLE attachments (
  id         TEXT PRIMARY KEY,     -- UUIDv4; the AAD of the blob is built from it
  data       BLOB NOT NULL,        -- nonce(12) || AES-256-GCM ciphertext+tag, as uploaded
  size       INTEGER NOT NULL,     -- bytes of `data` when it was stored
  state      TEXT NOT NULL,        -- 'pending_upload' | 'synced' | 'pending_delete'
  created_at TEXT NOT NULL
);
```

The item payload lists an item's files as `attachments: [{ id, file_name, size, mime }]`
(a field of every item type except `folder`, flattened next to `favorite` and
`folder_id`; omitted when empty). Which blobs are wanted is worked out from those
lists, not tracked separately: a blob that no live item refers to is released, which
drops its bytes at once and leaves the row as `pending_delete` until the server has
been told. Only the attachment commands change the list; saving an item from the
editor keeps the stored list, and importing items starts them without files.

A login may also carry `icon`: a small picture of its site as a
`data:image/png;base64,...` URL (at most 12 KiB, PNG only, no SVG or web address),
flattened next to `favorite` and `folder_id` and omitted when there is none. It is a
new optional field, so `schema_version` did not change and older payloads decode as
before. The browser extension sets it from the page the login was saved on; the apps
only show it. Saving an item from the desktop editor keeps the stored icon and ignores
whatever the editor sends, as it does for `attachments`.

Two more optional fields sit beside those, both omitted when unset, and neither can be
written by an editor in any app:

- `trashed_at`: Unix seconds (this device's clock, for show only) for an item in the
  trash. A folder cannot have one. Editing the item removes it.
- `password_history: [{ password, changed_at }]` on a login: up to 10 replaced passwords,
  newest first, each with the Unix time it was replaced. The times differ within one
  login, so `changed_at` also names the entry.

An app that does not know these fields shows trashed items as normal ones. The desktop
and Android apps up to 0.2.3 also drop both fields when they save such an item, which
brings it back and forgets its old passwords; later versions and the extension keep them.

Trusted SSH host keys are not a separate table: they live in the encrypted
`ssh_host` payload as `host_keys: [{ key_type, fingerprint, added_at }]`, so they
sync with the host in Phase 3 and require no local-only trust store.

## Server (PostgreSQL, Phase 3)
```sql
CREATE TABLE users (
  id               UUID PRIMARY KEY,
  email            TEXT NOT NULL UNIQUE,
  auth_hash        TEXT NOT NULL,      -- argon2id/bcrypt of the derived Auth Key
  kdf_params       JSONB NOT NULL,     -- {algo, salt, m, t, p, version}
  wrapped_vault_key BLOB NOT NULL,     -- envelope encrypts the Vault Key
  wrapped_nonce    BLOB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  disabled         BOOLEAN NOT NULL DEFAULT false,
  -- Phase 5 (migration 0006): the recovery kit. All four are NULL until a
  -- recovery key is set, and are replaced together when it is replaced.
  recovery_auth_hash         TEXT,        -- argon2id of the Recovery Auth Key
  recovery_wrapped_vault_key BLOB,        -- the Vault Key under the Recovery Wrap Key
  recovery_wrapped_nonce     BLOB,
  recovery_created_at        TIMESTAMPTZ,
  -- Phase 9 (migration 0007): set when a deletion was confirmed on the web page.
  -- The account is deleted at this time unless it is cancelled first.
  deletion_due_at            TIMESTAMPTZ
);
-- The recovery key itself, and the key derived from it that wraps the Vault
-- Key, are never stored. See SECURITY_MODEL.md, "Recovery key".

-- Phase 9: emailed links that confirm or cancel a deletion. Removed once used.
CREATE TABLE deletion_tokens (
  id         UUID PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL,        -- 'confirm' or 'cancel'
  token_hash TEXT NOT NULL,        -- sha256; the token itself is only in the email
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE devices (
  id                 UUID PRIMARY KEY,
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name               TEXT NOT NULL,
  refresh_token_hash TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at       TIMESTAMPTZ,
  revoked            BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE items (
  id         UUID NOT NULL,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_type  TEXT NOT NULL,
  ciphertext BLOB NOT NULL,
  nonce      BLOB NOT NULL,
  version    INTEGER NOT NULL,
  deleted    BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX idx_items_user_updated ON items (user_id, updated_at);

-- Phase 5: encrypted attachments. One immutable blob per file, never edited in
-- place. `data` is nonce(12) || AES-256-GCM ciphertext+tag, made on the device.
-- The file name, type and the item it belongs to are inside the encrypted item
-- payload, so the server cannot see them.
CREATE TABLE attachments (
  id         UUID NOT NULL,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  size       INTEGER NOT NULL,         -- bytes of `data`; used for the quota
  data       BLOB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
```

## Sync invariants

- Push (`PUT /items/{id}`) includes `base_version`; mismatch -> `409` with the
  server's current record.
- Pull (`GET /items?since=<cursor>`) returns rows with `updated_at` newer than
  the cursor, including tombstones.
- `updated_at` is server-assigned; the client cursor stores the server value.
- Conflict rule: the server version wins and the local edit is preserved as a
  conflict-copy item. Never delete data to resolve a conflict.

## Migration policy

- SQLite: numbered migrations in `apps/desktop/src-tauri` applied on app start.
- Postgres: Alembic revisions in `apps/server`.
- Encrypted payload format changes require a `schema_version` bump plus a
  documented migration or a compatibility reader. Never change a shipped format
  in place.
- **Additive fields (Phase 5):** a new payload field is added only as a
  `#[serde(default)]` field, which is the compatibility reader: older payloads
  still decode and the new field takes its default. `crypto::SCHEMA_VERSION`
  is **not** bumped for this, because it is bound into every item's AAD
  (`crypto::item_aad`) and a bump would make every existing item undecryptable.
  `storage::SCHEMA_VERSION` (the SQLite `user_version`) is a separate constant;
  it is bumped when a new local table is added.
- A client skips an item whose type or payload it cannot decode instead of
  failing the whole list, so an older build keeps working next to newer ones.
