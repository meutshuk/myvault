# MyVault

Zero-knowledge SaaS password manager with an integrated SSH terminal.

MyVault keeps logins, notes, SSH keys, and SSH hosts in an end-to-end encrypted
vault, syncs them through a hosted backend, and connects to your servers from a
built-in terminal using the stored key. No more editing `~/.ssh/config` on every
device.

## Why

- **Zero-knowledge sync**: the server only ever stores ciphertext. A fully
  compromised backend cannot read your vault.
- **SSH keys in the vault, usable from the app**: one click connects and opens a
  terminal, with host fingerprint verification (trust-on-first-use, fail closed
  on change).
- **Local-first**: the desktop app works fully offline; sync is additive.
- **Account-first**: register with email + OTP, then sign in on any device and
  your vault is restored automatically.

## Status

**Phases 0-5 are built:** the encrypted local vault (logins, credit
cards, notes, SSH keys, SSH hosts, with favorites and folders, one-time codes,
and encrypted file attachments that sync), the generator, clipboard auto-clear,
the integrated SSH terminal with host-key verification, the zero-knowledge sync
backend with multi-device encrypted synchronization, account-first onboarding,
automatic background sync, and import/export (Bitwarden, 1Password, encrypted
backup). You can change your master password, and every account has a
**recovery kit**: a printable PDF with a key that resets a forgotten master
password as a last resort. The master password is the only way to unlock the
vault: Touch ID was considered and dropped (see `docs/PHASE5_PLAN.md`). See
`docs/ARCHITECTURE.md` for the roadmap and `docs/SELF_HOSTING.md` for operating
the backend.

## Android

The same app runs on Android with biometric unlock and an autofill service that fills
logins in other apps and browsers. Build and install steps: `docs/ANDROID_RELEASE.md`.

## Stack

Tauri 2 desktop (React 19 + TypeScript UI, Rust core, SQLite) with a
FastAPI/PostgreSQL sync backend. SSH via russh, terminal via xterm.js.

## Development

Prerequisites: Node 20.12+ with pnpm, Rust stable, [uv](https://docs.astral.sh/uv/).
Docker only to run the backend the way an operator does.

```bash
pnpm install

# A sync server for MyVault Dev, in its own terminal. No Docker, PostgreSQL or email: it keeps
# its data in apps/server/myvault-dev.db and prints the sign-up codes.
pnpm server:dev

# Desktop app (compiles the Rust core, opens MyVault Dev with its own empty vault)
pnpm dev

# Both read .env.dev, which the first run makes and git ignores. Edit it to use other settings.

# Frontend checks
pnpm --filter @myvault/desktop test
pnpm --filter @myvault/desktop lint
pnpm --filter @myvault/desktop typecheck

# Rust core checks
(cd apps/desktop/src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)

# Server checks
(cd apps/server && uv sync --extra dev && uv run ruff check . && uv run mypy . && uv run pytest -q)

# Operator backend (Phase 3+)
cp .env.example .env    # then set DATABASE_URL and a real JWT_SECRET
docker compose up -d    # see docs/SELF_HOSTING.md for Cloudflare Tunnel setup
```

**macOS tip:** if Rust linking fails with an Xcode license error, run
`sudo xcodebuild -license accept` once (or prefix cargo commands with
`DEVELOPER_DIR=/Library/Developer/CommandLineTools`).

## Documentation

- `docs/PROJECT_SPEC.md` - scope and success criteria
- `docs/ARCHITECTURE.md` - components, data flows, repo layout, commands
- `docs/SECURITY_MODEL.md` - threat model, crypto design, policies
- `docs/DATABASE_SCHEMA.md` - local and server schemas
- `docs/SELF_HOSTING.md` - running the sync server and inspecting the data
- `AGENTS.md` - conventions for AI agents working in this repo

## License

TBD (AGPL-3.0 proposed).
