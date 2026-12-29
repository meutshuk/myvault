# MyVault - Agent Guide

Zero-knowledge SaaS password manager with an integrated SSH terminal. One
operator-hosted backend; users install the Tauri 2 desktop app (React/TS UI + Rust
core + SQLite). The FastAPI/PostgreSQL sync backend stores ciphertext only and is
treated as untrusted.

## Layout

- `apps/desktop/src` - React UI (Vite, Vitest, ESLint)
- `apps/desktop/src-tauri` - Rust core: vault, crypto, SQLite, SSH, terminal
- `apps/server` - FastAPI sync API, pytest, ruff, mypy
- `docs/` - plan of record: PROJECT_SPEC, ARCHITECTURE, SECURITY_MODEL, DATABASE_SCHEMA
- `docker-compose.yml` - operator stack (api; point it at your PostgreSQL)

## Commands

```bash
# Frontend (from repo root)
pnpm --filter @myvault/desktop test        # Vitest
pnpm --filter @myvault/desktop lint        # ESLint
pnpm --filter @myvault/desktop typecheck   # tsc --noEmit

# Rust core
cd apps/desktop/src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test

# Server
cd apps/server
uv sync --extra dev
uv run ruff check . && uv run mypy . && uv run pytest -q

# Run the app
pnpm server:dev                            # sync server for it: SQLite, codes printed
pnpm dev                                   # tauri dev (compiles Rust, opens window)
```

`pnpm dev` runs as MyVault Dev, with its own empty vault (`tauri.dev.conf.json`). Never start it
without that config: it would open the owner's real vault. The dev commands take their settings from
`.env.dev` (`scripts/with-dev-env.mjs`), never from the shell or `.env`.

**macOS toolchain quirk:** if linking fails with "You have not agreed to the Xcode
license agreements", either run `sudo xcodebuild -license accept` once, or prefix
cargo commands with `DEVELOPER_DIR=/Library/Developer/CommandLineTools` (works
without sudo; verified on this machine).

## Hard invariants (never violate)

- Master password, Master Key, Vault Key, plaintext items, and SSH private keys
  never reach React persistence, the server, logs, errors, or crash reports.
- Browser extension (Phase 6): all decrypting and encrypting happens in the shared
  Rust core compiled to WASM, in the background context only. Content scripts and
  pages never get keys, item lists or SSH secrets. See `docs/SECURITY_MODEL.md`.
- The server stores ciphertext + nonce + version only. It must never be able to
  decrypt anything.
- SSH connections originate from the desktop to the target host; the backend
  never proxies SSH.
- Crypto uses established crates only (Argon2id, AES-256-GCM via RustCrypto).
  No custom primitives. Unique nonce per encryption; AAD binds context.
- IPC commands are narrow and verb-based and require an unlocked vault where
  secrets are involved. Never expose generic command/shell execution.
- Clipboard writes happen in Rust (`item_copy_field`), not the webview.
- Changed SSH host fingerprint = hard block by default.
- Vault lock zeroizes keys and terminates SSH sessions (fail closed).
- An item in the trash is never listed, filled, used to connect or changed. Code that uses
  an item reads it with `vault::get_live_item` (`VaultIndex.get` in the extension);
  `vault::get_item` is only for showing one. Old passwords leave Rust one at a time.
- The leak check (`leaks.rs`) is off until the person turns it on, and sends 5 characters of a
  password's SHA-1 hash and nothing else. Nothing else from the vault goes to a third party. The
  password check returns item ids and problems, never a password.
- Trusted SSH host keys live in the `ssh_host` item; `ssh_connect` takes only a
  host item id (never host/port/credentials from JS). Keys created via
  `ssh_key_generate` are generated in and kept in the Rust core.

Details: `docs/SECURITY_MODEL.md`. If a task requires violating an invariant,
stop and flag it; do not silently change architecture.

## Workflow

- **Plan -> Code -> Review** in phases (see `docs/ARCHITECTURE.md` roadmap).
- **Phase gates:** each phase ends with a review (what was built, how to run it,
  test results) and requires explicit user approval before the next phase.
- **1 task = 1 commit**, tests ship in the same commit as the code. A task is not
  done until its tests pass.
- Code and docs disagreeing: code wins for behavior, docs win for architecture
  and security invariants. Flag discrepancies instead of guessing.
- Do not commit secrets or `.env` files; `.env.example` is the template.

## SSH on Android (Phase 8)

Plan of record: `docs/PHASE8_SSH_ANDROID_PLAN.md`. The SSH tab lists `ssh_host` items and
opens the desktop terminal (`features/terminal`) in `mobile/SessionScreen.tsx` with an
extra-keys row. Plain typing on the soft keyboard goes through `softKeyboard.ts`, because
xterm.js alone doubles and drops letters with Gboard. No new Rust or Kotlin, no new
invariants; the desktop ones apply.

## Android app (Phase 7, built)

Plan of record: `docs/PHASE7_MOBILE_PLAN.md`; trust boundary: the "Android app" section
of `docs/SECURITY_MODEL.md`. Built tasks 7.0 to 7.10; build and install steps are in `docs/ANDROID_RELEASE.md`.
Invariants for this work, in addition to the ones above:

- The autofill service never holds the vault and never puts a secret in a
  `FillResponse` before the person unlocks and picks a login.
- `autofill_fill` returns the credential to the Kotlin plugin only, not to React.
- Biometric unlock uses a Keystore key that needs a strong biometric and is
  invalidated on enrollment changes; the master password stays required after a
  restart, after 7 days and after 5 failed attempts.
- A web domain is trusted only from a known browser package; matching is on the
  registrable domain.

## Browser extension

`apps/extension` (WXT, React, Chrome/Brave/Edge and Firefox) signs in to the sync
server itself. The crypto lives in `crates/myvault-core`, used natively by the desktop
app and as WASM (`crates/myvault-wasm`) by the extension. Plan of record:
`docs/PHASE6_EXTENSION_PLAN.md`; trust boundary: `docs/SECURITY_MODEL.md`.
Details and the store notes: `apps/extension/README.md`.

```bash
pnpm --filter @myvault/extension test        # Vitest (jsdom, fake-indexeddb)
pnpm --filter @myvault/extension typecheck
pnpm --filter @myvault/extension lint
pnpm --filter @myvault/extension build       # Chrome MV3, .output/chrome-mv3
pnpm --filter @myvault/extension build:firefox && pnpm --filter @myvault/extension lint:firefox
pnpm --filter @myvault/extension test:e2e    # real browser + real server (see its README)
cargo test -p myvault-core -p myvault-wasm   # from the repo root, with the macOS prefix if needed
```

Extension invariants (in addition to the ones above):

- Only the WASM core decrypts. Content scripts hold no keys and are never given item
  lists. A secret reaches a page only through a one-use fill token bound to tab, frame,
  item and intent (15 s), and the page URL always comes from the browser's `sender`.
- The inline menu and the save bar are extension pages in frames; the page cannot read
  them, and the save bar never receives a password.
- Edits are patches of the decrypted JSON (`encrypt_patch`), so TOTP, folder,
  attachments and fields from a newer app survive. Never bump `crypto::SCHEMA_VERSION`.
- SSH private keys never cross into JS: views are redacted in WASM.
- The sync URL is fixed at build time (`WXT_MYVAULT_SYNC_URL`), never typed into the UI.
- No clipboard auto-clear in the extension (owner decision). The generate icon copies the
  password it makes under the same rule: no `clipboardRead`, no timer.
- A generated password is made in the background after a trusted click, saved to the vault
  there, and reaches the page only through a one-use fill token (intent `generate`).

## Current status

Phases 0-4 are built: crypto core, SQLite storage, vault lifecycle with
auto-lock, item CRUD (login/note/ssh_key/ssh_host), clipboard, generator, the
React workbench, the SSH terminal (russh, TOFU host-key verification, xterm.js),
and the zero-knowledge sync backend (FastAPI + Postgres, derived auth keys,
versioned encrypted sync with tombstones and conflict copies). Account-first
onboarding (email OTP registration, sign-in on any device) and automatic
background sync are built on top of Phase 3. Phase 4 provides multi-format
import/export (Bitwarden JSON, 1Password CSV, encrypted MyVault backup, and
plaintext CSV with safety warnings).

Frontend design tokens live in `apps/desktop/src/styles/tokens.css`. The only
place that calls Tauri `invoke` is `apps/desktop/src/lib/ipc.ts`; keep it that
way. SSH session state is routed through `src/features/terminal/useSessions.ts`;
sync HTTP lives in `apps/desktop/src-tauri/src/sync/`.

The password check is `myvault_core::audit` (feature `audit`, left out of the WASM build) behind
`security.rs`; the UI reads it from `SecurityContext` (`lib/security.ts`). The sites that support
one-time codes are in `crates/myvault-core/data/`, with the script that updates them.

The desktop, `src/mobile` and the extension's `popup/` share one design, but not their code. An
editor reports unsaved changes with `useReportUnsaved`, and every way out of it goes through
`leave` from `useUnsavedGuard`. What an app says after an action goes through `useSay`,
and a question before one through `ConfirmDialog`. On the desktop and Android a login's website is
opened by item id and position (`item_open_website`), never by an address from the UI.

Phase 5 is built (see `docs/PHASE5_PLAN.md`): favorites, folders and credit cards (5A); one-time codes (5B); encrypted
attachments that sync, 10 MiB a file and 100 MiB an account (5C); changing the
master password, the recovery kit (a PDF made in Rust) and resetting a forgotten
master password with it (5D). The recovery key is held only by the person: the
server keeps a hash of one derived key and a Vault Key wrapped under another, and
the Vault Key itself never changes. On the desktop there is no biometric or passkey
unlock: the master password is the only way in, and Touch ID was dropped by the owner
(it needs an Apple-signed app). The Android app is the one exception (Phase 7, below). New payload fields are `#[serde(default)]`
only, and `crypto::SCHEMA_VERSION` must not be bumped (it is bound into every
item's AAD).

Phase 6 is built: the shared core crate, the extension (sign-in, offline unlock, sync
with conflict copies, popup, inline menu, fill, save and update prompts, one-time codes,
cards), Firefox support and an end-to-end suite. Not built: autofill on page load,
per-item match modes, Safari, passkeys.

Phase 9 is built (`docs/PHASE9_ACCOUNT_DELETION_PLAN.md`): deleting an account, at once from the
app or 7 days after an emailed confirmation on the web. A new server table that holds account data
must be added to `delete_account` in `apps/server/app/deletion.py`.

The sync server has its own version: raise `__version__` in `apps/server/app/__init__.py`, with
`pyproject.toml` and the image names in the three compose files, for each change that gets deployed.

Each push to `develop` publishes MyVault Beta (`.github/workflows/beta.yml`, "Beta builds" in
`docs/RELEASING.md`), a separate app with its own id, data, server (`docker-compose.beta.yml`) and
update feed. Keep those separate from the real ones; the server version is in that file too.

Operating the backend: see `docs/SELF_HOSTING.md` (`docker compose up -d --build`).
The server stores ciphertext only; refresh tokens are wrapped under the vault key
on the client.
