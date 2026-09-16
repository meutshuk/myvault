# MyVault — Project Spec

Self-hosted, open-source password manager with an integrated SSH terminal.

## Problem

Password managers store SSH keys, but using them still means editing `~/.ssh/config`
on every device and copying key material out of the vault. Terminal-centric users
juggle multiple machines, keys, and host aliases manually.

## Solution

MyVault stores logins, notes, SSH keys, and SSH hosts in an end-to-end encrypted
vault, and connects to those hosts from a built-in terminal using the stored key —
one click, fingerprint-verified, on every device.

## Trust model (non-negotiable)

- The **desktop app is the trusted client**. Master password, vault key, plaintext
  items, and SSH private keys never leave it.
- The **sync server is untrusted** (zero-knowledge). It stores opaque ciphertext
  blobs and can never decrypt vault data, even if fully compromised.
- SSH connections originate from the desktop directly to the target server.
  The MyVault backend never proxies, executes, or sees SSH sessions.

## Scope — v1

### Vault (Phase 1)

- Create vault with master password; unlock/lock; auto-lock on idle/sleep
- Item types: login, secure note, SSH key, SSH host
- CRUD, search, password/passphrase generator
- Clipboard copy with automatic clearing
- Local SQLite store (ciphertext only); works fully offline

### SSH terminal (Phase 2)

- In-app ed25519 key generation and import of existing keys (OpenSSH/PEM)
- One-click connect from a stored host item
- Embedded terminal (xterm.js) with tabs, resize, scrollback
- Host key verification: trust-on-first-use with explicit dialog;
  changed fingerprint = hard block
- `~/.ssh/config` import *(deferred — not in v1 scope)*

### Sync (Phase 3)

- Self-hosted FastAPI + PostgreSQL backend (docker compose)
- Multi-user accounts, no sharing/orgs
- Zero-knowledge sync: versioned encrypted items, tombstones for deletes,
  conflicts resolved as conflict copies (never silent data loss)
- Device management: list and revoke devices

### Import / export (Phase 4)

- Import: Bitwarden (encrypted JSON export), 1Password export
- Export: encrypted backup, plus plaintext CSV with an explicit warning

### Platform

- macOS first (code kept cross-platform); Windows/Linux packaging later

## Out of scope — v1

- Browser extension, autofill
- TOTP codes
- Organizations / sharing
- SSH agent socket (using vault keys from external CLI tools)
- SFTP, port forwarding, session recording
- Mobile apps
- Password recovery (zero-knowledge = no recovery; encrypted export is the backup)

## Success criteria (Definition of Done)

1. Daily-drivable on macOS: vault, SSH terminal, sync across two devices.
2. Security test suite green: server cannot decrypt, tampered ciphertext rejected,
   fingerprint mismatch blocks, locked vault denies access.
3. A new user can self-host the backend with `docker compose up` and register.
4. Import from Bitwarden/1Password produces a working vault.

## License

TBD — proposed **AGPL-3.0** (standard for self-hosted open source; prevents closed
forks). Must be decided before the first public release.
