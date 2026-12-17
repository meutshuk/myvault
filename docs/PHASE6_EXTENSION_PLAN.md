# Phase 6: MyVault browser extension (Chromium + Firefox)

## Context

MyVault is desktop-only today, so users cannot autofill or save passwords in the browser.
A Manifest V3 prototype already exists in `apps/extension` (merged to `develop`/`main`
in Oct 2026, before Phase 5). It is no longer safe or correct:

- **Data loss:** `UPDATE_LOGIN` re-encrypts a hand-built `LoginPayload`, which drops
  `totp`, `favorite`, `folder_id` and `attachments` added in Phase 5.
- **Partial sync:** `listItems` reads one page and ignores `cursor`/`max_items_per_request`.
- **No conflict handling:** a `409` from `PUT /items` is just shown as an error.
- **XSS / leakage:** the in-page dropdown and save toast use `innerHTML` with vault names
  and page-provided usernames, and they live in the page DOM, so the page can read them.
- **Over-broad messages:** any content script can call `SEARCH_LOGINS` and get every
  password; matching trusts a URL sent in the message instead of the sender frame.
- **MV3 lifecycle:** the vault key lives in a service-worker variable, so it vanishes
  whenever Chrome stops the worker (about 30 s idle).
- **Second crypto stack:** Argon2/AES run in JS (hash-wasm + WebCrypto), against the
  "RustCrypto only" invariant. The server URL is typed into the UI, which goes against
  ARCHITECTURE ("fixed at build time").

**Decisions (from the user):** a standalone extension that talks to the sync server
itself, with the crypto in a **shared Rust crate compiled to WASM**. Rebuild
`apps/extension` in place. Name it **MyVault**, using the Latchkey/Arctic Slate design
for layout and colours. Target **Chromium (Chrome, Brave, Edge) and Firefox** in v1.

**Design source:** the Figma file was not readable when this was planned (the Figma
connector was not authorized). The plan uses the Stitch exports in
`~/Downloads/stitch_secure_vault_password_manager/extension_*` (8 screens: unlock, vault +
autofill, item detail, add-item picker, new login, new card, new note, generator) and
`latchkey_design_system.md`. **Not designed yet:** Settings, the in-page inline menu, the
save/update bar, signed-out first run vs. returning unlock. These follow the same tokens.

**Prerequisite (met):** Phase 5D (`feature/recovery-kit`) is merged into `develop`.
Phase 6 branches start from `develop`.

---

## Architecture

```
popup / settings (React, extension origin)        content script (any site; low trust)
   │ typed runtime messages                          │ field detection, fill, submit capture
   ▼                                                  ▼  (never gets the vault list)
background (Chrome: service worker / Firefox: event page)
   ├─ router: authorizes every message by sender (popup | ext frame | content frame)
   ├─ session: vault key in WASM memory + chrome.storage.session (memory-only)
   ├─ store: IndexedDB mirror of server ciphertext + cursor + wrapped vault key
   ├─ sync engine: paginated pull, push with base_version, 409 → conflict copy
   └─ WASM: myvault-core (Argon2id, AES-256-GCM, HKDF, payloads, TOTP, generator)
   │ HTTPS (ciphertext only; host_permissions skip CORS)
   ▼
FastAPI sync server (unchanged)                    desktop app (same core crate, native)

extension-origin iframes injected into pages: inline menu, save/update bar
(the page cannot read them; the content script only gets the one credential it fills)
```

### Key handling in the browser (needs a SECURITY_MODEL update first)
- Unlock: `prelogin` → Argon2id in WASM → HKDF auth key → `login` → unwrap vault key.
  The master password and master key are zeroized inside WASM straight away.
- The vault key is held in WASM memory and copied to `chrome.storage.session`
  (memory-only, cleared on browser exit, closed to content scripts by default), so a
  worker restart can rebuild the session without asking again. Lock clears both.
- **Offline unlock:** the wrapped vault key and KDF params are cached in IndexedDB, so
  unlock works without the network. The refresh token is wrapped under the vault key, as
  on desktop (`crypto::wrap_sync_token`).
- A password change elsewhere revokes this device. Refresh then returns 401: wipe the
  token, show "Signed out because the master password changed", and require a full sign-in.
- **SSH secrets never cross into JS.** WASM returns redacted views of `ssh_key` items
  (no `private_key`/`passphrase`). SSH items are listed with "Open in desktop app" only.
- Content scripts never load WASM, never get lists of items, and only get a credential
  when the user acts (click in the inline menu, popup Autofill, or keyboard shortcut), and
  only if the sender frame's origin matches the item.

### Payload compatibility (critical)
- Never bump `crypto::SCHEMA_VERSION` (it is bound into every item's AAD).
- **Edits are patches:** WASM `item_patch` decrypts to `serde_json::Value`, applies the
  changed fields, checks the result still deserializes as `ItemPayload`, then encrypts
  **the Value**. Fields the extension doesn't know about (newer desktop) survive.
- New items are built through `ItemPayload` in core, so desktop and extension serialize
  them the same way.

---

## Phase 6 tasks (branch per sub-phase from `develop`, 1 task = 1 commit with its tests, push + ask before each merge, phase gate after each)

### 6A Shared Rust core: `refactor/myvault-core-crate`
- **A0 `docs: plan the browser extension`** (this commit): this plan is
  `docs/PHASE6_EXTENSION_PLAN.md`. It adds an "Browser extension" section to `docs/SECURITY_MODEL.md`: threat rows (malicious
  page, compromised content script, other extensions, local machine while unlocked),
  storage.session rule, autofill policy, extension clipboard policy. Move "Browser
  extension, autofill" into scope in `PROJECT_SPEC.md`. Add Phase 6 to the roadmap in
  `ARCHITECTURE.md`. Change the AGENTS.md invariants so that in the extension, the WASM
  core is the only place that decrypts. *Needs the owner's approval before 6A code starts.*
- **A1 `refactor(core): extract crypto into a shared crate`**: new `crates/myvault-core`
  (crypto.rs: `derive_master_key`, `derive_auth_key`, `wrap/unwrap_vault_key`,
  `item_aad`, `encrypt/decrypt`, sync-token wrap, `KdfParams`, `Envelope`, attachment AAD).
  `apps/desktop/src-tauri` gets a path dependency and re-exports, so call sites do not
  change. Add a root `Cargo.toml` workspace (`apps/desktop/src-tauri`, `crates/*`). The
  moved tests run in core.
- **A2 `refactor(core): move item payloads, totp and generator into core`**:
  `ItemPayload`, `ItemMeta`, `SshAuth`, `SshHostKey`, `AttachmentRef` (from `vault.rs`), and
  `totp.rs` and `generator.rs`. Remove anything that depends on rusqlite or Tauri.
- **A3 `feat(core): patch edits, redacted views and strength estimate`**: `item_patch`
  (keeps unknown fields), `redacted_view` (strips SSH secrets, masks card number to last 4
  for list rows), `password_entropy_bits`. Tests: unknown field round-trip, patch can't
  change `type`, redaction.
- **A4 `feat(wasm): wasm bindings for the core`**: `crates/myvault-wasm` (wasm-bindgen,
  `getrandom` with the JS backend, `zeroize`). A narrow API: `unlock(email, password,
  kdf, wrapped) -> SessionHandle`, `session_from_key`, `export_session_key`,
  `decrypt_item`, `encrypt_new_item`, `item_patch`, `totp_now`, `generate_password`,
  `auth_key`, `wrap/unwrap_refresh_token`, `lock()`. Built with `wasm-pack --target web`.
  Tests: `wasm-pack test --node` plus **cross-compat fixtures** (ciphertext from native
  desktop code decrypts in WASM, and the other way). Measure Argon2 (64 MiB, t=3, p=4)
  time and log it in the review.

### 6B Extension foundation: `feature/extension-foundation`
- **B1 `chore(extension): rebuild the extension scaffold`**: `git rm` the old
  `src/`, `dist/`, old tests and `test-live-*.mjs`. Scaffold with **WXT** (MV3 for Chrome
  and Firefox from one codebase, multiple entrypoints, browser polyfill, zip packaging),
  React 19, TS, Vitest, ESLint. The sync URL is set at build time
  (`WXT_MYVAULT_SYNC_URL`, default `http://127.0.0.1:8000`) and added to
  `host_permissions`. CSP `script-src 'self' 'wasm-unsafe-eval'`. Permissions: `storage`,
  `alarms`, `idle`, `scripting`, `activeTab`, `contextMenus`, `offscreen` (Chrome only).
  Add `packages/*` to `pnpm-workspace.yaml`. Update the root scripts
  (`extension:dev`, `extension:build`, `extension:build:firefox`, `extension:zip`).
- **B2 `feat(extension): design tokens and base components`**: `packages/tokens`
  (Arctic Slate light/dark CSS variables, fonts, Material Symbols subset), shared with
  desktop where it lines up with `apps/desktop/src/styles/tokens.css`. Components:
  `PopupShell` (top bar with lock icon + active-tab domain), `BottomNav`
  (Vault / Generator / Settings), `Button`, `TextField`, `SecretField`, `ListRow`,
  `Chip`, `TotpBadge`. Popup is 380×600.
- **B3 `feat(extension): vault session`**: `background/session.ts` around WASM:
  sign-in, unlock (offline-capable), lock, auto-lock alarm (default 15 min to match the
  design; 1/5/15/60/browser-restart choices), lock on `idle` "locked", rebuild from
  storage.session when the worker wakes, sign-out (`POST /auth/logout`, wipe IndexedDB).
  Device name "MyVault for Chrome" / "MyVault for Firefox".
- **B4 `feat(extension): encrypted store and sync engine`**: IndexedDB (`idb`) for items
  (ciphertext, nonce, version, deleted, dirty flag), cursor and wrapped keys. Sync:
  push dirty items with `base_version`; on 409 the server copy wins and the local edit is
  saved as a conflict copy (same rule as desktop `sync/mod.rs`). Then pull
  `GET /items?since=` **in a loop until a short page**, with tombstones applied. On 401,
  refresh, and if refresh fails, sign out. Alarm every 1 min while unlocked, plus on
  unlock and after each local write. Decrypted index (names/usernames/URLs only) in
  worker memory, rebuilt on wake.
- **B5 `feat(extension): message router with sender checks`**: typed message union per
  caller. Popup/ext-frame messages need `sender.url` on the extension origin.
  Content-script messages are limited to: `frame_context` (lock state + count of matches
  for `sender.origin`), `fill_request(itemId)` (only after a gesture token from our
  iframe), `capture_submit`, and `open_popup`. Origin always comes from `sender`, never
  the payload. Tests: a content script cannot list, search, or fill across origins.

### 6C Popup UI: `feature/extension-popup` (one design screen per commit)
- **C1 Unlock / sign-in** (`extension_login_unlock`): first run = email + master
  password; returning = password only with "Not you? Sign out"; Argon2 progress; error
  codes mapped to copy; "No account? Create one in the MyVault desktop app".
- **C2 Vault** (`extension_vault_autofill`): "Current tab" card with Autofill / User /
  Pass / live TOTP; "All items (n)" with search, favorites first, folder filter, type
  icons (card shows •••• last4 + expiry); `+ New`; pop-out into its own window
  (`open_in_new`); lock button.
- **C3 Item detail** (`extension_item_detail`): login / card / note / SSH (redacted).
  Copy buttons; the clipboard is cleared after 45 s (Chrome via offscreen document,
  Firefox via the background page) only if it still holds our value. Reveal toggle,
  TOTP countdown, "Autofill on <domain>", Edit.
- **C4 Create and edit** (`extension_add_item_picker`, `extension_create_login`,
  `extension_create_credit_card`, `extension_create_secure_note`): folder picker from
  folder items, Generate in the password field, "From active tab" URL, TOTP secret
  checked in WASM, card number/expiry normalized by core, delete with confirm (tombstone).
  Edits go through `item_patch`.
- **C5 Generator** (`extension_password_generator`): length 8–64, character sets,
  entropy bits + strength label, Copy, Regenerate, "Save as new login".
- **C6 Settings** (new, in the design system): auto-lock, lock on system lock,
  autofill-on-page-load (off by default, with a warning), offer to save logins,
  never-save sites, URL matching default (base domain / host / exact), theme
  (system/light/dark), account email + Sign out, version + sync status/"Sync now".

### 6D In-page autofill and save: `feature/extension-autofill`
- **D1 `feat(extension): form field detection`**: classify fields as username,
  current-password, new-password, one-time-code, cc-name/number/exp/csc, using
  `autocomplete`, type, name/id/label/placeholder heuristics, forms and formless
  groups, shadow DOM, `all_frames`. Throttled MutationObserver. Tests: jsdom fixtures
  of common login/signup/change-password/checkout/2-step forms.
- **D2 `feat(extension): inline menu`**: a small icon in the focused field opens an
  extension-origin iframe (`web_accessible_resources`, `use_dynamic_url` on Chrome)
  listing matches for that frame. When locked it shows "Unlock" and opens the popup
  (`action.openPopup`). Built with `textContent`/React only, never `innerHTML`.
  Dismissed on blur/Esc/scroll.
- **D3 `feat(extension): fill pipeline`**: matching with the public suffix list
  (`tldts`, registrable domain by default; per-item modes later). The background checks
  that the frame origin matches the item before it sends anything. Ask before filling on
  `http:` pages, in a cross-origin iframe of another site, or in hidden/zero-size fields.
  Fill sets values through native setters and fires input/change events. Keyboard
  command (Ctrl/Cmd+Shift+L) and a context menu entry "Fill with MyVault".
- **D4 `feat(extension): one-time codes and cards`**: fill a `one-time-code` field on
  the next page from the item used for the login (same site, within 5 min), otherwise
  offer copy. Card fill on checkout forms (number, name, expiry in split or MM/YY form,
  CSC), only from the inline menu or popup.
- **D5 `feat(extension): save and update prompts`**: capture on submit, on Enter, and on
  SPA navigation after a password field was filled. Pending state in storage.session per
  tab, so it survives redirects. The save/update bar is an extension iframe; the
  password is never sent back to the page. Update uses `item_patch` (keeps TOTP, folder,
  attachments). "Never for this site" list. While locked: "Unlock to save".

### 6E Firefox, end-to-end and release prep: `feature/extension-release`
- **E1 `feat(extension): firefox support`**: WXT Firefox target (event page,
  `browser_specific_settings.gecko.id`, no offscreen). Onboarding step to request host
  permissions (optional by default in Firefox MV3). `web-ext lint` passes.
- **E2 `test(extension): end-to-end tests`**: Playwright with Chromium loading the
  built extension against `docker compose up` + local fixture pages. Covers sign in,
  item created by a desktop-format fixture shows up, autofill, save prompt,
  update keeps TOTP/folder, lock after alarm, revoke after password change.
- **E3 `docs(extension): commands, architecture and store notes`**: AGENTS.md
  (commands, current status, extension invariants), ARCHITECTURE (components, layout),
  SELF_HOSTING (build with your sync URL), privacy note for the store listings, root
  scripts, `wxt zip` for both browsers.

Release (only when asked): `release/x.y.z` per global git workflow; the extension
version in `wxt.config.ts`/package.json follows the repo version.

---

## Critical files

- New: `crates/myvault-core/`, `crates/myvault-wasm/`, `Cargo.toml` (workspace),
  `packages/tokens/`, `apps/extension/{wxt.config.ts, entrypoints/{background,popup,
  content,inline-menu,save-bar,offscreen}/, src/{session,store,sync,router,detect,fill,
  match}/}`
- Changed: `apps/desktop/src-tauri/{Cargo.toml, src/crypto.rs, src/vault.rs,
  src/totp.rs, src/generator.rs}` (become re-exports), `pnpm-workspace.yaml`,
  root `package.json`, `docs/{SECURITY_MODEL,ARCHITECTURE,PROJECT_SPEC}.md`, `AGENTS.md`
- Reused as-is: server `GET /items?since=` + `cursor`, `PUT /items/{id}` (409 body),
  `/auth/{prelogin,login,refresh,logout}`. **No server changes expected.** Extension
  fetches with host_permissions skip CORS, so `cors_origins` stays empty.
- Reference for behaviour parity: `apps/desktop/src-tauri/src/sync/mod.rs` (conflict
  copies, tombstones), `crypto.rs` (AAD strings), the field-detection ideas in the old
  `content/autofill.ts`.

## Verification

- **Each commit:** desktop checks from AGENTS.md (`cargo fmt --check`, `clippy -D warnings`,
  `cargo test` with `DEVELOPER_DIR=…` if needed; Vitest/lint/typecheck) plus
  `cargo test -p myvault-core`, `wasm-pack test --node crates/myvault-wasm`,
  `pnpm --filter @myvault/extension test lint typecheck`, and server
  `ruff/mypy/pytest` when touched.
- **6A gate:** desktop app still unlocks an existing vault and syncs (`pnpm dev`), so
  the crate move changed nothing. Cross-compat fixtures pass. Argon2 timing reported.
- **6B gate:** a background test harness against `docker compose up` signs in, pulls
  more than `max_items_per_request` items, makes a 409 and gets a conflict copy,
  survives a forced worker restart (`chrome://serviceworker-internals` → stop) without
  asking for the password, and locks on the alarm.
- **6C/6D:** load unpacked in Chrome/Brave (`pnpm extension:dev`), screenshot each popup
  screen next to its Stitch design. Fill and save on fixture pages and a few real sites.
  Edit a login in the extension and check in the desktop app that TOTP, folder,
  favorite and attachments are unchanged.
- **6E:** Playwright suite green. `web-ext run` smoke test in Firefox. Change the master
  password on desktop → the extension is signed out on the next sync.
- **Security checks:** a hostile fixture page tries to read the inline menu/save bar
  DOM, send runtime messages, and plant hidden fields; nothing leaks. No secrets in the
  console (grep the logs). `storage.local`/IndexedDB hold only ciphertext and wrapped
  keys.
