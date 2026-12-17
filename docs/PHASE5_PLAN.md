# Phase 5: build the "Soon" features

## Status

| Sub-phase | Branch | State |
|-----------|--------|-------|
| 5A item organisation | `feature/item-organisation` | done |
| 5B TOTP | `feature/totp` | done |
| 5C attachments | `feature/attachments` | done |
| 5D recovery kit | `feature/recovery-kit` | done (D0 to D5) |
| 5E Touch ID | `feature/touch-id` | **blocked at E0** |

The branches are stacked in that order on `feature/stitch-desktop-ui`, which is not yet
in `develop`. Nothing is merged and there is no git remote.

**E0 is blocked on the owner.** The machine this was built on has Touch ID hardware but no
code-signing identity (`security find-identity -v -p codesigning` finds none), no
provisioning profile, and no macOS entitlements in `tauri.conf.json`. A biometry-protected
Keychain item needs an Apple Developer team ID, a signing certificate and a provisioning
profile for the `keychain-access-groups` entitlement. As this plan says, nothing weaker is
built in its place, and E1 and E2 wait for E0 to be shown to work with the owner's account.
Until then the passkey button on the lock and sign-in screens stays a disabled "Soon"
placeholder (`SoonButton` in `features/lock/AuthLayout.tsx`, with the `.soon` CSS in
`styles/app.css` and `features/items/parts.css`), so the final cleanup that removes them
belongs with E2.

## Context

The new desktop UI (`feature/stitch-desktop-ui`) shows seven features as disabled "Soon"
placeholders: favorites, credit cards, folders, one-time codes (TOTP), attachments,
passkey unlock and the recovery key. This plan builds all seven so another model can
carry it out task by task. The owner has decided:

- **Passkey unlock becomes Touch ID unlock.** It is opt-in per device, and the key sits in
  the macOS Keychain behind Touch ID. A real WebAuthn passkey is out of scope.
- **Recovery key works like 1Password's Emergency Kit.** It is a random key that only the
  user holds. It can be downloaded as a PDF and is a last resort for a forgotten master
  password. The server only ever stores a wrapped copy of the vault key and a hash. Using
  the key resets the master password and issues a new key.
- **Attachments sync through the server.** The limits are 10 MiB per file and 100 MiB per
  account; both are server settings.
- **TOTP is now in scope**, even though PROJECT_SPEC lists it as out of scope today. The
  docs change first.

Every vault has a server account (onboarding is account-first). So recovery always runs
through the server, and there is no local-only recovery path.

---

## Ground rules for the implementing model (read before any task)

1. **Read first:** `AGENTS.md`, `docs/SECURITY_MODEL.md`, `docs/DATABASE_SCHEMA.md`,
   `~/.claude/CLAUDE.md` (git workflow). The hard invariants in AGENTS.md always apply.
   If a task seems to need breaking one, stop and ask.
2. **Branches:** first, `feature/stitch-desktop-ui` must be merged into `develop`, and only
   with the owner's OK. After that, each sub-phase below is one branch from `develop`, with
   the name given. Each task is one Conventional Commit, and its tests go in the same
   commit. Push the branch, then **ask before merging**. Never commit on `develop`/`main`.
3. **Phase gate:** after each sub-phase, report what was built, how to run it and the test
   results. Wait for approval before starting the next sub-phase.
4. **Checks before every commit** (all must pass):
   `pnpm --filter @myvault/desktop test && pnpm --filter @myvault/desktop lint && pnpm --filter @myvault/desktop typecheck`;
   in `apps/desktop/src-tauri`: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`
   (prefix with `DEVELOPER_DIR=/Library/Developer/CommandLineTools` if the Xcode licence blocks linking);
   in `apps/server`: `uv run ruff check . && uv run mypy . && uv run pytest -q`.
5. **Payload compatibility (critical):** add new payload fields **only** as
   `#[serde(default)]` fields. **Do not bump `crypto::SCHEMA_VERSION`** (it is bound into
   every item's AAD in `crypto::item_aad`, so bumping it breaks decryption of every
   existing item). This is the "compatibility reader" path in DATABASE_SCHEMA's migration
   policy; add a note there saying so. The SQLite version `storage::SCHEMA_VERSION`
   (currently 3) is a different constant; bump that one for new local tables.
6. **IPC:** `apps/desktop/src/lib/ipc.ts` is the only place that calls `invoke`. Every new
   command needs: a Rust `#[tauri::command]`, a registration in `lib.rs`
   `generate_handler!`, a typed wrapper in `ipc.ts`, and a `vi.fn()` in
   `src/test/fakeIpc.ts`. Commands are narrow verbs that require an unlocked vault.
7. **Secrets stay in Rust where possible.** Clipboard writes go through `item_copy_field`.
   Files are chosen and written through native dialogs called from Rust, so file bytes
   never pass through the webview. TOTP codes are computed in Rust.
8. **Every `match` on `ItemPayload`** must cover the new variants. The compiler will list
   them: `vault.rs`, `impex.rs` (CSV export, `ImportSummary`), `commands/impex.rs`.
9. **Removing a "Soon" placeholder** means updating its test as well. The tests that
   assert "coming soon" are in `Sidebar.test.tsx`, `ItemEditor.test.tsx`,
   `LockScreen.test.tsx` and `WelcomeScreen.test.tsx`. Remove the `.soon`/`.is-soon` CSS
   only once nothing uses it.

---

## 5A: Item model, favorites, folders, credit cards — branch `feature/item-organisation`

No server changes are needed: the server accepts any `item_type` of 32 characters or fewer.

### A0 `docs: plan phase 5 scope`
- Update `docs/PROJECT_SPEC.md` to add a "Phase 5" scope list covering all seven features.
  Remove TOTP and "Password recovery" from out-of-scope, and add the recovery kit as the
  *only* recovery path.
- Add Phase 5 rows to the roadmap in `docs/ARCHITECTURE.md`.
- In `docs/DATABASE_SCHEMA.md`, add the additive-field policy note from rule 5.

### A1 `feat(vault): add favorite and folder fields to every item`
- `apps/desktop/src-tauri/src/vault.rs`: add `#[serde(default)] favorite: bool` and
  `#[serde(default)] folder_id: Option<String>` to the Login, Note, SshKey and SshHost
  variants. Add the accessors `favorite()`, `folder_id()`, `set_favorite()` and
  `set_folder()`, written in the same style as `name()`/`with_name_suffix()`.
- Add `favorite: bool` and `folder_id: Option<String>` to `ItemIndexEntry` (`index_entry()`).
- **Forward compatibility:** `list_items` must skip records that fail to decode instead of
  failing the whole list. Skip silently and log only the event name through
  `logging::event`, never contents. Then a future item type cannot break an older build.
- New commands in `commands/mod.rs`:
  - `item_set_favorite(id, favorite)`
  - `item_set_folder(id, folder_id: Option<String>)`

  Both load the item, change the field, then call `vault::save_item`, so the version is
  bumped and the item is marked dirty. Secrets never travel to the webview and back.
- `ipc.ts`: add `favorite?: boolean; folder_id?: string | null` to each item type and to
  `ItemIndexEntry`.
- Tests:
  - an old payload JSON without the new fields still decodes;
  - the fields round-trip;
  - `item_set_favorite` bumps the version and sets dirty;
  - a locked vault denies both commands;
  - `list_items` skips one corrupt record and still returns the rest.

### A2 `feat(desktop): favorites`
- `Sidebar.tsx`: make "Favorites" a real filter. Change the `Filter` type to accept
  `"favorites"`, and count `items.filter(i => i.favorite)`.
- `VaultShell.tsx`: add the counts and filtering for favorites (around lines 132–161 and
  `FILTER_HEADINGS`).
- `ItemDetail.tsx`: the star button calls `api.itemSetFavorite`, uses `starFill` when the
  item is a favorite, and has `aria-pressed`.
- `ItemParts.tsx`: `EditorBar` takes `favorite`/`onToggleFavorite` props. All four editors
  (`ItemEditor`, `KeyForm`, `HostForm`, plus the new card editor) keep `favorite` in their
  local state and send it in the payload.
- `ItemList.tsx`: show a small star on favorite rows.
- Tests: the sidebar filter shows only favorites; toggling the star calls the command; the
  editor saves `favorite`.

### A3 `feat(vault): folders`
- New variant `Folder { schema_version, name }` with type string `"folder"`. It has no
  favorite, folder or attachment fields; their accessors return defaults.
- `list_items` **excludes** folders from the item index.
- New commands:
  - `folder_list() -> Vec<{id, name}>`, sorted by name.
  - `folder_save(id: Option<String>, name)`.
  - `folder_delete(id)`: first clears `folder_id` on every item in that folder (re-saving
    each), then tombstones the folder. Do it in one SQLite transaction.
- Folders are flat (no nesting). Duplicate names are allowed. A `folder_id` that points at
  a missing folder is shown as "No folder"; this can happen after a sync race.
- Conflict copies already work through `with_name_suffix`. Add the Folder arm.
- Tests:
  - folder CRUD;
  - deleting a folder clears its members' `folder_id` and bumps their versions;
  - folders do not appear in `list_items`;
  - a locked vault denies every folder command.

### A4 `feat(desktop): folders in the sidebar and editors`
- `Sidebar.tsx`: list folders under "Folders" with counts. Clicking one filters by it; use
  a `Filter` union such as `{ folder: string }`, or a separate `folderFilter` state in
  `VaultShell`.
  - "Add folder" (`folderAdd`) opens an inline name input.
  - "Manage folders" (`tune`) opens a `Dialog` (`components/Dialog.tsx`) to rename or
    delete. Delete asks for confirmation: "Items in it move to No folder."
- `ItemParts.tsx`: `FolderCard` becomes a `<select>` with "No folder" plus the folders,
  taking `value`/`onChange`. Pass `folders` down from `VaultShell`. It is used by
  `ItemEditor`, `KeyForm` (two places) and `HostForm`.
- `ItemDetail.tsx`: show the folder name in the detail header or card.
- Refresh `folder_list` wherever `item_list` is refreshed, including after sync.
- Tests: create, rename and delete a folder; filtering by folder; the editor saves
  `folder_id`.

### A5 `feat(vault): credit card items`
- New variant `Card` with these fields:
  - `schema_version, name, cardholder_name, number, exp_month, exp_year, code, pin, notes`
  - `favorite, folder_id` (and `attachments` once 5C lands)
  - `exp_month` is `""` or `"01"`–`"12"`; `exp_year` is `""` or 4 digits; all fields are
    strings and default to empty.
- `validate()`: the name is required. If `number` is set, strip spaces and dashes; it must
  be 12–19 digits. If `code` is set, it must be 3–4 digits. If `pin` is set, it must be
  4–12 digits. The month and year must be valid when set. Store `number` normalised to
  digits only.
- `subtitle()`: brand plus the last 4 digits, e.g. "Visa •••• 4242". Detect the brand in
  Rust from the prefix: Visa 4; Mastercard 51–55 and 2221–2720; Amex 34/37; Discover
  6011/65; anything else is "Card".
- `field()`: `"number"`, `"code"`, `"pin"`, `"cardholder_name"`, so `item_copy_field`
  works.
- `impex.rs`:
  - CSV export: add the card columns. Keep it compatible by appending columns, not
    reordering.
  - Bitwarden import: map `type: 3` (`card` object: `cardholderName`, `number`,
    `expMonth`, `expYear`, `code`). Also map `favorite`, `folders[]` + `folderId` (create
    the Folder items first) and `login.totp` (stored once 5B lands; until then, ignore it).
  - Add `cards` to `ImportSummary`.
- `lib.rs` menu: add "New Card" in the File menu and a `filter-card` entry in View
  (`CmdOrCtrl+6`). Map both in `VaultShell` `MENU_FILTERS` and the menu handler.
- Tests: validation edge cases; brand detection; the subtitle never contains more than the
  last 4 digits; round-trip; Bitwarden fixtures for a card, a folder and a favorite.
  Use test number 4111111111111111.

### A6 `feat(desktop): credit card editor and detail`
- New `src/features/items/CardForm.tsx`, matching the Stitch design
  (`/Users/utshuk/Downloads/stitch_secure_vault_password_manager/add_edit_credit_card_desktop/code.html`).
  Its fields: Title (Credit Card), Folder, Cardholder name, Card number, Expiry (one
  "MM / YY" input parsed into month and year), CVV, PIN, Note.
  Reuse `EditorBar`, `TitleCard`, `FieldCard`, `NoteCard` and `PasswordField` (for CVV
  and PIN).
- `ItemDetail.tsx`: add a card section. The number is masked as `•••• 4242` and has a
  reveal button and a copy button (`item_copy_field(id,"number")`). CVV and PIN are masked
  with reveal and copy. Add a `KIND_LABEL` entry for `card` and `COPY_LABEL` entries.
- `VaultShell.tsx`: enable "Add a credit card" in the picker (line ~310) and the "Credit
  cards" sidebar section. Add `"card"` to `ItemType` and `Filter`. `ItemGlyph` needs a
  card glyph (the `card` icon already exists in `Icon.tsx`).
- Tests: creating a card; the masked number in the detail view; copy calls the command;
  the sidebar count.

---

## 5B: TOTP — branch `feature/totp`

### B1 `feat(vault): store and generate one-time codes`
- Add `totp-rs` (features `otpauth`). It is built on RustCrypto `hmac`/`sha1`/`sha2`.
  Use the *unchecked* constructor so 80-bit secrets (16 base32 characters, the common
  Google Authenticator size) are accepted.
- Login gets `#[serde(default)] totp: String`. It holds either a base32 secret or an
  `otpauth://totp/...` URI, normalised on save: trimmed, spaces removed, upper-case base32.
- `validate()`: if `totp` is non-empty, it must parse. Supported: SHA1, SHA256 and SHA512;
  6–8 digits; a 15–120 s period (default 30). Add `AppError::InvalidTotp` with the message
  "invalid 2FA secret".
- New command `item_totp(id) -> { code, period, remaining_secs }`. It returns the current
  code, **never the secret**.
- `item_copy_field(id, "totp")`: compute the current code in Rust and copy it. Handle this
  before the `field()` lookup in `commands/mod.rs`.
- Imports: Bitwarden `login.totp`, and the 1Password CSV column `otpauth` / "one-time
  password" if present. Add CSV export column `totp`.
- Tests:
  - RFC 6238 SHA1 test vector (secret `12345678901234567890`, T=59 → `94287082`, 8 digits);
  - base32 and URI parsing;
  - an invalid secret is rejected;
  - `item_totp` on a login without TOTP returns `InvalidInput`;
  - a locked vault is denied.

### B2 `feat(desktop): 2FA codes in the login editor and detail`
- `ItemEditor.tsx` (~line 224): replace the "Soon" row with an input labelled "2FA secret
  key or otpauth:// link". The value is masked by default, with a show toggle. Show the
  Rust validation error.
- `ItemDetail.tsx` (~line 362): show the code as "123 456" with a countdown ring or bar
  and a copy button. Poll `item_totp` once per second only while the detail is visible
  and the vault is unlocked; stop on unmount or lock.
- Tests: the code renders; copy calls `itemCopyField(id,"totp")`; the timer is cleared on
  unmount (use fake timers).

---

## 5C: Attachments — branch `feature/attachments`

**Design:** each attachment is an immutable encrypted blob. Wire and storage format:
`nonce(12) || AES-256-GCM ciphertext`. It is encrypted with the vault key, with
AAD = `b"myvault:attachment:v1:" + attachment_id`. The item payload holds only metadata:
`attachments: Vec<AttachmentRef { id, file_name, size, mime }>`. The server sees blob
ids, sizes and counts; document this in SECURITY_MODEL.

### C1 `feat(server): encrypted attachment store`
- `app/config.py`: `max_attachment_bytes = 10 MiB`, `attachment_quota_bytes = 100 MiB`.
  Document both in `docs/SELF_HOSTING.md` and `.env.example`.
- Model `Attachment(user_id, id, size, data LargeBinary, created_at)` with
  PK `(user_id, id)`, plus Alembic migration `0005_attachments.py`.
- New router `app/routers/attachments.py`, registered in `main.py`:
  - `PUT /api/v1/attachments/{id}`: raw `application/octet-stream` body. Check
    `Content-Length` and the bytes actually read against the per-file limit
    (+28 bytes overhead), then the per-user quota. Return **413** with detail
    `attachment_too_large` or `quota_exceeded`. If the id already exists, return **409**,
    because blobs are immutable.
  - `GET /api/v1/attachments/{id}`: returns the raw bytes; **404** for a missing id or
    another user's id.
  - `DELETE /api/v1/attachments/{id}`: **204**; deleting a missing id is also 204.
  - `GET /api/v1/attachments`: `{ items: [{id,size,created_at}], used_bytes, quota_bytes }`.
- Tests (`tests/test_attachments.py`, following the `test_items.py` style):
  - round-trip;
  - oversize gives 413;
  - quota gives 413;
  - cross-user access gives 404;
  - an immutable PUT gives 409;
  - the stored bytes are exactly what the client sent (the server never transforms them);
  - unauthenticated requests get 401.

### C2 `feat(vault): local attachment storage and commands`
- Add `tauri-plugin-dialog` and register it in `lib.rs`. It is called **from Rust only**
  (`app.dialog().file()...blocking_pick_file / blocking_save_file`), so no JS dialog
  permission is added to `capabilities/default.json`.
- `storage.rs`: new table `attachments(id TEXT PK, data BLOB, size INTEGER, state TEXT,
  created_at TEXT)`, where state is `pending_upload | synced | pending_delete`. Bump
  `storage::SCHEMA_VERSION` to 4. `storage::reset` deletes all attachments.
- Payload: add `#[serde(default)] attachments: Vec<AttachmentRef>` to Login, Note, SshKey,
  SshHost and Card. `save_item` **keeps the stored `attachments` list and ignores what the
  webview sends**, because only the attachment commands change it.
- New commands. Each runs its dialog on a blocking thread.
  - `attachment_add(item_id)`: opens the file picker, enforces 10 MiB locally, reads the
    file into `Zeroizing<Vec<u8>>`, encrypts it, stores it as `pending_upload`, appends
    the ref and saves the item. Returns the `AttachmentRef`.
  - `attachment_save_as(item_id, attachment_id)`: opens the save dialog with the file
    name, decrypts and writes the plaintext to the chosen path.
  - `attachment_remove(item_id, attachment_id)`: drops the ref and saves the item. It
    marks the blob `pending_delete` **only if no other live item references it**; conflict
    copies can share blobs.
- `delete_item` runs the same unreferenced-blob check for that item's attachments.
- Tests:
  - encrypt/decrypt round-trip;
  - a tampered blob is rejected;
  - an attachment id swap fails (AAD);
  - `save_item` keeps the stored refs;
  - a shared blob survives deleting one of the two items;
  - a locked vault is denied;
  - over 10 MiB is rejected.
  - Split the dialog code from the core logic (a `fn add_bytes(conn, session, item_id,
    name, bytes)`) so tests need no UI.

### C3 `feat(sync): sync attachments`
- `sync/mod.rs` `SyncClient` gets `upload_attachment`, `download_attachment` (its own
  size cap: 10 MiB + 28 bytes, **not** `JSON_LIMIT`), `delete_attachment` and
  `attachment_usage`.
- `commands/sync.rs` `run()` order:
  1. upload `pending_upload` blobs;
  2. push items (existing);
  3. pull items (existing);
  4. download blobs referenced by live items but missing locally;
  5. send deletes for `pending_delete` blobs that are still unreferenced after the pull.
- If one blob fails with 413 or 404, **do not fail the whole sync**. Count it in
  `SyncReport` (new fields `attachments_blocked`, `attachments_missing`) and retry on the
  next sync.
- Tests: plan/ordering unit tests in the style of `plan_pull`; a blocked upload does not
  stop item sync.

### C4 `feat(desktop): attachments card`
- `ItemParts.tsx` `AttachmentsCard` becomes real. It lists the files (name, size), with
  "Save as…" and "Remove" (confirm) on each, plus an "Add file" button and the hint "Up to
  10 MB per file. Files are encrypted with the item." Files that aren't downloaded yet show
  "Waiting to download".
- Detail view: fully interactive. Editors: show the list read-only. For new items the
  hint is "Save the item to add files"; otherwise "Add files from the item page". This
  keeps the editor's Cancel honest.
- Sync card in `Sidebar.tsx`: show "Storage full: N files waiting to upload" when
  `attachments_blocked > 0`.
- `ImpexPanel`: add a note that the encrypted backup and CSV don't include attachments.
- Tests: add, save-as and remove call the commands; the read-only state in editors; the
  storage-full message.

---

## 5D: Change master password + recovery kit — branch `feature/recovery-kit`

### D0 `docs(security): recovery kit and password change`
**Do this before any code; docs win for architecture.** Rewrite the "Account recovery"
policy row and section in `SECURITY_MODEL.md`, and update the `users` table in
`DATABASE_SCHEMA.md`.

**Recovery key `R`:**
- 20 random bytes (160 bits), shown as Crockford base32: `MV1-XXXX-XXXX-…` (8 groups of 4).
- Parsing ignores case, dashes and spaces, and maps O→0 and I/L→1.
- `recovery_wrap_key = HKDF-SHA256(R, info="myvault-recovery-wrap-v1")`
- `recovery_auth_key = HKDF-SHA256(R, info="myvault-recovery-auth-v1")`
- The vault key is wrapped under `recovery_wrap_key`, with AAD `myvault:recovery-wrap:v1`.

**What the server stores:**
- the Argon2 hash of `recovery_auth_key`, using the same hasher as `auth_hash`;
- the recovery-wrapped vault key and its nonce;
- `recovery_created_at`.

It never receives `R`. One recovery key is active at a time. Using it rotates it.

**Change password or recover:** the vault key does **not** change; it is only re-wrapped.
Both actions revoke all other devices, clear the password hint, email the account owner
(when mail is configured) and turn off Touch ID.

### D1 `feat(server): password change and recovery endpoints`
- Migration `0006_recovery.py`: nullable `recovery_auth_hash`, `recovery_wrapped_vault_key`,
  `recovery_wrapped_nonce` and `recovery_created_at` on `users`.
- Endpoints in `app/routers/auth.py`:
  - `POST /api/v1/auth/password` (bearer). Body: `{current_auth_key, auth_key, kdf_params,
    wrapped_vault_key, wrapped_nonce}`. Verifies the current key; updates; revokes every
    device except the caller's; clears the hint; returns 204.
  - `PUT /api/v1/auth/recovery` (bearer). Body: `{current_auth_key, recovery_auth_key,
    recovery_wrapped_vault_key, recovery_wrapped_nonce}`. Sets or replaces the recovery
    material.
  - `POST /api/v1/auth/recover/start`. Body: `{email, recovery_auth_key}`. Returns
    `{recovery_wrapped_vault_key, recovery_wrapped_nonce}`, or a **generic 401** that is
    the same for an unknown email, no recovery set, or a wrong key. Run a dummy Argon2
    verify so timing is similar. Uses the `auth` rate-limit bucket.
  - `POST /api/v1/auth/recover/complete`. Body: `{email, recovery_auth_key, auth_key,
    kdf_params, wrapped_vault_key, wrapped_nonce, new_recovery_auth_key,
    new_recovery_wrapped_vault_key, new_recovery_wrapped_nonce, device_name}`. Re-verifies
    the old recovery key, replaces everything, revokes **all** devices, clears the hint,
    sends the notification email, and issues a new device and tokens (`TokenResponse`).
- `GET` account info (or the prelogin response) gains `has_recovery: bool`, so the client
  can show the recovery state.
- Tests:
  - after a change, the old password fails and the new one works;
  - other devices are revoked;
  - a wrong `current_auth_key` gets 401;
  - recover/start gives identical 401s for an unknown email and a wrong key;
  - recover/complete rotates the recovery key (the old key now fails);
  - the server never stores the raw recovery key (`test_security.py` style);
  - rate limiting applies.

### D2 `feat(vault): change master password`
- `vault.rs` gets `change_password(conn, session, current, new)`: verify current, new
  `KdfParams::recommended()`, re-wrap the same vault key, and derive the new auth key.
- Command `account_change_password(current, new)`: call the server first, and update the
  local meta only after it succeeds. If offline, fail with `Network` and change nothing.
  (Touch ID doesn't exist yet. E1 adds the call that turns it off here.)
- **Fix `guard_local_vault`** in `commands/sync.rs`. Today it fails with `VaultMismatch`
  when signing in on device B after the password changed on device A, because it tries the
  *new* password against the *old* local wrap. Instead, prove the vault is the same by
  decrypting any local item record with `remote_vault_key` (AEAD success means it is the
  same vault). Then `write_vault_material` re-wraps the local vault under the new password.
- UI: Settings → Security gets a "Change master password" section. Ask for current, new
  and confirm, reusing the strength checks and `PasswordField` from `WelcomeScreen.tsx`.
  Warn that "Your other devices will be signed out."
- Tests: change then unlock with new succeeds and old fails; offline failure leaves the
  vault unchanged; the `guard_local_vault` regression (re-wrapped local vault + remote key
  → OK; a different vault → `VaultMismatch`).

### D3 `feat(vault): recovery key and recovery kit PDF`
- New `src-tauri/src/recovery.rs`: generate, format and parse `R`, the HKDF derivations,
  and wrap/unwrap.
- Add the `printpdf` crate and use built-in Helvetica/Courier fonts (no font files).
  `fn recovery_kit_pdf(email, server_host, key, created) -> Vec<u8>`.
  The PDF contains:
  - the title "MyVault Recovery Kit";
  - the email and server;
  - the recovery key in large monospace;
  - the created date;
  - the instructions: "Last resort. Use this only if you forget your master password.
    Keep it offline, print it, and store it somewhere safe. Anyone with this key and your
    email can reset your master password." Using it replaces the kit.
- A pending key is held in `AppState` as `Zeroizing`. It is cleared on lock, sign-out and
  activation, and after 15 minutes.
- Commands:
  - `recovery_key_create(current_password)`: re-verify the password, generate a pending
    `R`, return the formatted key for one-time display.
  - `recovery_kit_save()`: build the PDF from the pending key and open the Rust save
    dialog (default name `MyVault Recovery Kit.pdf`).
  - `recovery_key_activate()`: send `PUT /auth/recovery`, then clear the pending key.
- Tests: format/parse round-trip and typo tolerance; the derivations are deterministic and
  distinct; the PDF starts with `%PDF`; activation with no pending key gets
  `InvalidInput`; a locked vault is denied.

### D4 `feat(desktop): recovery kit setup in onboarding and settings`
- New `src/features/recovery/RecoveryKitStep.tsx`. It shows the key (monospace, grouped),
  a "Download recovery kit (PDF)" button and a required checkbox "I've saved my recovery
  kit somewhere safe". "Continue" is disabled until the checkbox is ticked and the PDF has
  been saved once.
- `WelcomeScreen.tsx`: add a 4th create-account step, "Recovery kit", after the password
  step. Update `CREATE_STEPS`/`StepProgress`. It cannot be skipped.
- Settings → Security: "Recovery kit: created <date>" with "Replace recovery kit", or
  "No recovery kit" with a warning style and "Create recovery kit" for existing accounts.
  Both paths ask for the master password and then reuse `RecoveryKitStep`.
- Clear the displayed key from React state on unmount and on lock.
- Tests: Continue is gated; the PDF save calls the command; the onboarding step order.

### D5 `feat(desktop): reset master password with the recovery key`
- Commands:
  - `recovery_check(email, recovery_key)`: calls `recover/start` and unwraps the vault key
    into a pending *recovery session* in Rust (not an unlocked vault). It expires after
    10 minutes and is zeroized on cancel.
  - `recovery_complete(new_password)`: new KDF and wrap, new auth key, generates the new
    `R`, calls `recover/complete`, then stores the account and unlocks. Returns the new
    formatted key for the mandatory kit step. (E1 later adds turning off Touch ID here.)
  - Works on a device that already has this vault (re-wraps locally; use the D2 guard to
    check it is the same vault) and on a new device (then pull items as in a normal
    sign-in).
- UI: `AuthLayout.tsx` `RecoveryKeyLink` becomes a real, deliberately quiet link: "Forgot
  master password?" on the lock screen and the sign-in password step. It opens
  `RecoveryFlow.tsx`, which has these steps:
  1. Last-resort warning: "This resets your master password, signs out your other
     devices, and replaces your recovery kit."
  2. Email + recovery key.
  3. New master password + confirm.
  4. `RecoveryKitStep` with the new key (mandatory).
  5. Unlocked.
- Tests:
  - a wrong key shows a generic error;
  - the full flow calls the commands in order;
  - the new kit step is required;
  - Rust: the recovered vault decrypts existing items (vault key unchanged) and the old
    password no longer unlocks.

---

## 5E: Touch ID unlock — branch `feature/touch-id`

**Prerequisite / risk:** Touch ID-protected Keychain items need the data-protection
keychain, and that needs an app signed with an Apple Developer team ID plus a
`keychain-access-groups` entitlement. Unsigned `pnpm dev` builds get
`errSecMissingEntitlement`.

### E0 `chore(macos): signing spike for Touch ID keychain`
This is a time-boxed spike. Using the owner's Apple Developer account:
- add an entitlements file (`bundle.macOS.entitlements` in `tauri.conf.json`, access group
  `$(TeamID).com.myvault.desktop`);
- build a signed app;
- confirm that a biometry-protected Keychain item can be written and read.

**If it cannot be done, stop and report to the owner. Do not fall back to a weaker,
in-process-only Touch ID check.**

### E1 `feat(macos): Touch ID unlock core`
- Add `security-framework` (generic-password options with access control
  `BIOMETRY_CURRENT_SET`, the data-protection keychain and
  `WhenUnlockedThisDeviceOnly`) and `objc2-local-authentication` (`LAContext`
  `canEvaluatePolicy` for the availability check). Both go behind
  `#[cfg(target_os = "macos")]`; other platforms report unavailable.
- Design:
  - A random `K_bio` lives in the Keychain (service `com.myvault.desktop.biometric`,
    account = device id).
  - SQLite meta `biometric_wrapped_vault_key` = AES-GCM(`K_bio`, vault key, AAD
    `myvault:biometric-wrap:v1`).
  - Reading `K_bio` triggers the system Touch ID prompt.
  - If the fingerprints change, `BIOMETRY_CURRENT_SET` invalidates the item, so the app
    falls back to the password.
- Put the Keychain behind a trait `BiometricStore` with a macOS implementation and an
  in-memory fake for tests.
- Commands:
  - `biometric_status() -> {available, enabled, reason?}`
  - `biometric_enable()` (vault must be unlocked)
  - `biometric_disable()`
  - `vault_unlock_biometric()`: runs on a blocking thread; on success it unlocks the
    session exactly like `vault_unlock` and calls `state.touch()`.
- Disable automatically on: sign-out (`account_logout` deletes the Keychain item, and
  `storage::reset` removes the meta), password change (add the call to
  `account_change_password` from D2), recovery (add it to `recovery_complete` from D5), and
  any unwrap failure. Fail closed.
- Tests (with the fake store): enable → lock → biometric unlock works; disable removes
  both parts; a password change and sign-out clear the enrolment; a corrupt wrap fails
  closed and disables.

### E2 `feat(desktop): Touch ID button and setting`
- `LockScreen.tsx`: replace `SoonButton` with "Unlock with Touch ID" (fingerprint icon),
  shown only when `biometric_status` reports available and enabled. Show errors inline,
  and keep the password form as the fallback.
- `WelcomeScreen.tsx`: **remove** the passkey button. There's no local vault to unlock
  there.
- Remove the now-unused `SoonButton`.
- Settings → Security: an "Unlock with Touch ID" toggle. When it's unavailable, explain
  why ("Needs a signed build" / "No Touch ID on this Mac").
- Tests: the button is shown or hidden by status; a click calls the command; the toggle
  calls enable/disable; the welcome screen no longer shows a passkey button.

---

## Final cleanup (last commit on the last branch)
- Confirm `grep -rn "coming soon\|className=\"soon\"\|is-soon" apps/desktop/src` returns
  nothing. Then remove the `.soon`/`.is-soon` CSS (`styles/app.css:545`,
  `features/items/parts.css:13-21`).
- Update `AGENTS.md` "Current status" and `README.md` with the Phase 5 features.

## Critical files (by area)
- Rust: `src-tauri/src/vault.rs`, `commands/mod.rs`, `commands/sync.rs`, `sync/mod.rs`,
  `storage.rs`, `impex.rs`, `lib.rs`, `state.rs`, `error.rs`; new `recovery.rs` and
  `biometric.rs` (+ `attachments.rs`).
- Server: `app/models.py`, `app/schemas.py`, `app/config.py`, `app/routers/auth.py`, new
  `app/routers/attachments.py`, `migrations/versions/0005_*`, `0006_*`.
- React: `lib/ipc.ts`, `test/fakeIpc.ts`, `features/vault/{Sidebar,VaultShell}.tsx`,
  `features/items/{ItemParts,ItemDetail,ItemEditor,ItemList}.tsx`, new `CardForm.tsx`,
  `features/ssh/{KeyForm,HostForm}.tsx`, `features/lock/{LockScreen,AuthLayout}.tsx`,
  `features/onboarding/WelcomeScreen.tsx`, `features/settings/{SettingsPanel,SettingsView}.tsx`,
  new `features/recovery/*`.

## Verification (each sub-phase, then end to end)
1. All checks in ground rule 4 pass.
2. Start the server (`docker compose up -d --build`, or `uv run uvicorn app.main:app` in
   `apps/server`) and run `pnpm dev`.
3. Manual run-through on two app data directories (two devices; e.g. a second user account
   or a copied app with a different identifier):
   - **5A:** star an item, make a folder, move items into it, add a card. Check that it all
     appears on device 2 after sync; delete the folder → its items show "No folder".
   - **5B:** add the TOTP secret `JBSWY3DPEHPK3PXP`; the code matches `oathtool --totp -b
     JBSWY3DPEHPK3PXP`; copy, then the clipboard clears.
   - **5C:** attach a PDF; it syncs to device 2; "Save as" gives an identical file
     (`shasum`). An 11 MB file is refused. Lower `ATTACHMENT_QUOTA_BYTES` to see the
     "Storage full" message. The Postgres `attachments.data` column contains no plaintext.
   - **5D:**
     - create an account → the kit step is mandatory → the PDF opens and shows the key;
     - change the password → device 2 is signed out → signing in there with the new
       password keeps its items;
     - forget the password → recover with the kit → the old kit no longer works → the new
       kit is shown.
   - **5E (signed build only):** enable Touch ID → lock → unlock with a finger; sign out
     → the button is gone; change the password → the button is gone until re-enabled.
4. Security spot checks: `MYVAULT_LOG` output shows only command names; the server DB holds
   no plaintext for cards, TOTP, folder names, attachment names or recovery keys.
