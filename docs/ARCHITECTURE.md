# MyVault — Architecture

## Components

```
┌─────────────────────────────── Desktop (trusted) ───────────────────────────────┐
│                                                                                 │
│  React + TypeScript UI          Rust core (Tauri 2)                             │
│  ┌──────────────────┐  IPC     ┌─────────────────────────────────────────────┐ │
│  │ items, vault     │ ───────▶ │ vault · crypto · SQLite · SSH client        │ │
│  │ ssh, terminal    │ ◀─────── │ clipboard · generator · session registry    │ │
│  └──────────────────┘  events   └──────────────┬──────────────────────────────┘ │
│                                                │                                │
└────────────────────────────────────────────────┼────────────────────────────────┘
                                                 │
                        ┌────────────────────────┼─────────────────────┐
                        │ HTTPS (encrypted blobs)│                     │ SSH (direct)
                        ▼                        │                     ▼
              ┌───────────────────┐              │            ┌──────────────────┐
              │ FastAPI (untrusted)│             │            │  SSH servers     │
              │ PostgreSQL         │             │            └──────────────────┘
              └───────────────────┘              │
```

- **React** is a UI layer. It renders the vault index and transiently shows secrets
  for display only. It never persists secrets and never talks to the network
  except through the Rust core.
- **Rust core** owns all sensitive operations: crypto, key lifecycles, SQLite,
  SSH, clipboard, terminal sessions.
- **FastAPI/PostgreSQL** stores per-user encrypted blobs, item versions, and
  account/device records. It is treated as compromised-by-default.

## Repository layout

```
apps/desktop        Tauri app
  src/              React UI (features: vault, items, ssh, terminal, settings)
  src-tauri/        Rust core
    src/            commands/, vault/, db/, ssh/, ...
apps/server         FastAPI sync server (Phase 3)
  app/              main.py, auth.py, items.py, devices.py, models.py
  tests/
docs/               PROJECT_SPEC, ARCHITECTURE, SECURITY_MODEL, DATABASE_SCHEMA
docker-compose.yml  operator backend (api; external PostgreSQL)
```

## Browser extension (Phase 6)

A second client (`docs/PHASE6_EXTENSION_PLAN.md`, `apps/extension/README.md`). It does not talk to the
desktop app. It signs in to the sync server itself and holds its own device record.

```
popup / iframes (React) ─ typed messages ─▶ background (service worker / event page)
content script (page, no keys) ─────────────▶   router → session → store → sync
                                                 └─ myvault-core as WASM
                                                          │ HTTPS (ciphertext)
                                                          ▼  FastAPI (untrusted)
```

The crypto, item payloads, TOTP and generator move to a shared crate
(`crates/myvault-core`) used natively by the desktop app and as WASM by the extension.
`docs/SECURITY_MODEL.md` has the extension's trust boundary.

## Key management

```
Master Password ──Argon2id(salt, versioned params)──▶ Master Key (in Rust memory only)
Master Key ──AES-256-GCM key wrap──▶ wrapped Vault Key blob (stored locally + on server)
Vault Key (random 256-bit) ──AES-256-GCM──▶ each item ciphertext
Recovery Key (random 160-bit, held by the user) ──HKDF──▶ wrap key ──▶ recovery-wrapped Vault Key (server only)
```

- `Master Key` never leaves Rust memory; zeroized on lock.
- `Vault Key` is unwrapped on unlock, held in Rust memory, zeroized on lock.
- Server-side auth uses a **derived auth key** (HKDF from Master Key, distinct
  purpose) — the master password itself is never transmitted.
- Master password change re-wraps the Vault Key; items are not re-encrypted.
- The recovery key is the last resort for a forgotten master password. The server
  holds the Vault Key wrapped under a key derived from it and cannot open it.
  Using it resets the master password and issues a new key.

Details and parameters: `SECURITY_MODEL.md`.

## Item payloads

All item content is a JSON document encrypted as a single blob. Types:

```jsonc
// login
{ "type": "login", "schema_version": 1, "name": "…", "username": "…",
  "password": "…", "urls": ["…"], "notes": "…" }

// note
{ "type": "note", "schema_version": 1, "name": "…", "content": "…" }

// ssh_key
{ "type": "ssh_key", "schema_version": 1, "name": "…", "key_type": "ed25519",
  "public_key": "…", "private_key": "…", "passphrase": null }

// ssh_host
{ "type": "ssh_host", "schema_version": 1, "name": "prod-web", "hostname": "…",
  "port": 22, "username": "deploy", "auth": { "method": "key", "key_item_id": "…" },
  "host_keys": [ { "key_type": "ssh-ed25519", "fingerprint": "SHA256:…", "added_at": "…" } ] }
```

`ssh_host` references its key or login by item id; both are encrypted, and references
resolve after decryption. Trusted host keys are stored in the host item itself, so
trust travels with the host when sync lands. The server sees none of these fields.

## IPC design

- Commands are narrow and verb-based (`item_copy_field`, `terminal_write`), never
  generic (`execute_shell`, `run_command`).
- Every command that touches vault data requires an unlocked vault; the core
  re-checks lock state per call, independent of UI state.
- Secrets reach React only for display (`item_get`). Clipboard writes bypass the
  webview entirely (`item_copy_field` handled in Rust), from an item and from its row in the list.
- `item_open_website` takes an item id and the position of a saved website, never an address.
- Terminal data flows as events; terminal sessions are terminated on vault lock.

## SSH session flow

```
UI "Connect" ─▶ IPC ssh_connect(host_item_id)
   Rust: decrypt ssh_host + referenced ssh_key
       ─▶ TCP connect ─▶ host key ─▶ fingerprint check (TOFU / hard block)
       ─▶ public-key auth ─▶ drop key material
       ─▶ open channel, request PTY (xterm-256color)
xterm.js ◀─ terminal-output events ── session task
   │
   └─ terminal_write / terminal_resize / terminal_disconnect ─▶ IPC
```

## Accounts and sync

- The sync server URL is fixed at build time (`MYVAULT_SYNC_URL`, default
  `http://127.0.0.1:8000`); it is not entered in the UI.
- With no local vault the app opens an account-first welcome screen: **create**
  (email → OTP → master password) or **sign in** (email + master password).
  Registering generates the vault key in Rust and creates the account; signing in
  restores the wrapped vault key and materializes the vault on this device.
- Connecting is one step: the client calls `/auth/prelogin`, which returns KDF
  params only for an existing account. Known account => sign in; unknown =>
  create the account (registering the same wrapped vault key).
- With `REQUIRE_EMAIL_VERIFICATION` enabled, `POST /auth/register/start` emails a
  single-use 6-digit OTP and `POST /auth/register` consumes it; the desktop can
  request a code (`account_request_verification`) and retry with it. Key handling
  is unchanged — the web page never sees the master password.
- **Automatic sync**: a background task pushes local changes and pulls remote
  updates every `auto_sync_secs` (default 60, `0` disables) while the vault is
  unlocked; connecting syncs immediately. Offline ticks are skipped and retried,
  and success emits `sync-completed` so the UI reloads.
- Each item has a monotonic `version`. Clients push with `base_version`; the
  server rejects mismatches with `409` and returns its current copy.
- On conflict the client keeps both: server version wins and the local edit is
  saved as an explicit conflict-copy item. Nothing is silently lost. A local delete
  is not an edit: it gives way to the newer server version, and the item comes back.
  A local version that cannot be decrypted is replaced by the server's, so one
  damaged item cannot stop the rest from syncing.
- Saving an item keeps payload fields the app does not know, so an older app never
  drops what a newer one added.
- **Trash**: a trashed item is an ordinary edit that sets `trashed_at` inside the
  encrypted payload, so it syncs like one and the server cannot tell. It leaves every
  list, search, autofill and SSH connection; its files stay and still count toward the
  quota. Moving an item to the trash gives way to a newer edit, as a delete does. After
  30 days an app replaces it with a tombstone. The age runs from the item's `updated_at`,
  which the server stamps, to the time the server put in this sync's access token
  (`iat`), so a device with a wrong clock cannot empty the trash early. Only items the
  server already holds are removed this way. A vault without an account has only the
  device's clock, and does this on unlock. The rule lives in `myvault_core::trash`.
- **Old passwords**: when a login's password changes, the core adds the replaced one to
  `password_history` (last 10, newest first), whichever app made the change.
- **Ignored warnings** of the password check are a list in the item's payload, so they
  follow the item to every device. A new password clears those about the old one.
- Deletes are tombstones (`deleted=true` + newer version) so they propagate.
- Pull is cursor-based (`GET /items?since=…`); the cursor lives in local `meta`.
- The server enforces per-user isolation, blob size limits, and rate limits.
- **Password and recovery** (all under `/auth/`, so on the `auth` rate limit):
  `POST /auth/password` (change the password; signs out other devices),
  `PUT /auth/recovery` (set or replace the recovery key), `GET /auth/recovery`
  (whether there is one, and its date), `POST /auth/recover/start` and
  `POST /auth/recover/complete` (reset a forgotten master password with the key).
  The desktop only changes its local copy after the server agrees, so a change
  made offline is refused.
- **Attachments** ride along with every sync, after the item steps are ordered so
  that a reference never reaches another device before its file: (1) upload files
  waiting to go up, (2) push items, (3) pull items, (4) fetch files that pulled
  items refer to and this device lacks, (5) tell the server to delete files that no
  live item refers to any more. A file is never re-sent while the account is full
  (the client asks `GET /attachments` for the quota first). Trouble with a single
  file, such as too big, quota used up, or not yet uploaded by the other device,
  never stops the items from syncing: it is counted in the sync report
  (`attachments_blocked`, `attachments_missing`) and tried again next time. A blob
  is only kept if it opens under the vault key with its own id, so a wrong or
  damaged download is dropped. When a conflict copy is made, its files are queued to
  upload again, because another device may already have deleted the shared blob.

## Tech stack

| Layer    | Choice                                        |
|----------|-----------------------------------------------|
| Desktop  | Tauri 2, React 19, TypeScript, Vite           |
| Core     | Rust (RustCrypto crates, russh, rusqlite)     |
| Terminal | xterm.js                                      |
| Server   | FastAPI, SQLAlchemy, Alembic, PostgreSQL      |
| Tests    | cargo test, Vitest + Testing Library, pytest  |

## Development commands

```bash
pnpm dev                # desktop app (tauri dev)
pnpm build              # production desktop build
pnpm --filter @myvault/desktop test    # frontend unit tests
pnpm --filter @myvault/desktop lint
pnpm --filter @myvault/desktop typecheck

cd apps/desktop/src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings && cargo test

cd apps/server && uv sync --extra dev && uv run ruff check . && uv run mypy . && uv run pytest
docker compose up -d    # operator backend (Phase 3+)
```

The desktop app traces every IPC command and app event to stderr as
`[myvault HH:MM:SS] ipc|event <name>`. Names only — never arguments or secrets.
Set `MYVAULT_LOG=0` to silence it.

## Roadmap

| Phase | Deliverable                              | Status      |
|-------|------------------------------------------|-------------|
| 0     | Scaffold, docs, CI, hardening baseline   | done        |
| 1     | Local vault (usable offline)             | done        |
| 2     | SSH terminal                             | done        |
| 3     | Zero-knowledge sync backend              | done        |
| 3.5   | Account-first onboarding, OTP, auto-sync | done        |
| 4     | Import/export, packaging, release        | done        |
| 5A    | Favorites, folders, credit cards         | done        |
| 5B    | One-time codes (TOTP)                    | done        |
| 5C    | Encrypted attachments + sync             | done        |
| 5D    | Change password, recovery kit, reset     | done        |
| 5E    | Touch ID unlock                          | dropped     |
| 6A    | Shared Rust core crate + WASM build      | done        |
| 6B    | Extension foundation: session, sync      | done        |
| 6C    | Extension popup UI                       | done        |
| 6D    | In-page autofill, save and update        | done        |
| 6E    | Firefox, end-to-end tests, release prep  | done        |
| 7A    | Android build, mobile shell, screens     | planned     |
| 7B    | Biometric unlock (Android)               | planned     |
| 7C    | Autofill matching + AutofillService      | planned     |
| 7D    | Android release build                    | planned     |
| 8     | SSH tab on Android                       | not started |
| 9     | iOS app and AutoFill                     | not started |

Phase 7 plan: `docs/PHASE7_MOBILE_PLAN.md`.

5E was dropped: Touch ID-protected Keychain items need an app signed with an Apple
Developer team ID and a `keychain-access-groups` entitlement, and the owner chose not
to take that on. The master password is the only way to unlock. See
`docs/PHASE5_PLAN.md`.
