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
pnpm dev                                   # tauri dev (compiles Rust, opens window)
```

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

## Browser extension (planned)

Phase 6 adds `apps/extension` (WXT, Chrome/Brave/Edge/Firefox) and shared crates in
`crates/` (`myvault-core`, `myvault-wasm`). Plan of record:
`docs/PHASE6_EXTENSION_PLAN.md`. Never bump `crypto::SCHEMA_VERSION`; extension edits
patch the decrypted JSON so unknown fields survive.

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

Phase 5 is built (see `docs/PHASE5_PLAN.md`): favorites, folders and credit cards (5A); one-time codes (5B); encrypted
attachments that sync, 10 MiB a file and 100 MiB an account (5C); changing the
master password, the recovery kit (a PDF made in Rust) and resetting a forgotten
master password with it (5D). The recovery key is held only by the person: the
server keeps a hash of one derived key and a Vault Key wrapped under another, and
the Vault Key itself never changes. There is no biometric or passkey unlock: the
master password is the only way in, and Touch ID was dropped by the owner (it
needs an Apple-signed app). New payload fields are `#[serde(default)]`
only, and `crypto::SCHEMA_VERSION` must not be bumped (it is bound into every
item's AAD).

Operating the backend: see `docs/SELF_HOSTING.md` (`docker compose up -d --build`).
The server stores ciphertext only; refresh tokens are wrapped under the vault key
on the client.
