# MyVault — Project Spec

Zero-knowledge SaaS password manager with an integrated SSH terminal. The server
is operated centrally (one instance, hosted by us); users just install the app.

## Problem

Password managers store SSH keys, but using them still means editing `~/.ssh/config`
on every device and copying key material out of the vault. Terminal-centric users
juggle multiple machines, keys, and host aliases manually.

## Solution

MyVault stores logins, notes, SSH keys, and SSH hosts in an end-to-end encrypted
vault, and connects to those hosts from a built-in terminal using the stored key —
one click, fingerprint-verified, on every device. Users register with an email and
master password; the encrypted vault syncs through our hosted backend and is
restored on any device they sign in to.

## Trust model (non-negotiable)

- The **desktop app is the trusted client**. Master password, vault key, plaintext
  items, and SSH private keys never leave it.
- The **sync server is untrusted** (zero-knowledge). It stores opaque ciphertext
  blobs and can never decrypt vault data, even if fully compromised — so operating
  it centrally does not expose user data.
- SSH connections originate from the desktop directly to the target server.
  The MyVault backend never proxies, executes, or sees SSH sessions.

## Scope — v1

### Vault (Phase 1)

- Master password creates/encrypts the vault; unlock/lock; auto-lock on idle/sleep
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

### Accounts and sync (Phase 3)

- Operator-hosted FastAPI + PostgreSQL backend, zero-knowledge
- Email + master-password accounts; optional email-verified registration (6-digit
  OTP) and an optional master-password hint
- Account-first onboarding: the first page registers (email → OTP → master
  password) or signs in; signing in on a new device restores the vault
- Automatic sync while unlocked: push local changes and pull remote updates on an
  interval, with an immediate sync on connect
- Versioned encrypted items, tombstones for deletes, conflicts resolved as
  conflict copies (never silent data loss)
- Device management: list and revoke devices

### Import / export (Phase 4)

- Import: Bitwarden (encrypted JSON export), 1Password export
- Export: encrypted backup, plus plaintext CSV with an explicit warning

### Organisation, protection and recovery (Phase 5)

Details and task breakdown: `docs/PHASE5_PLAN.md`.

- Favorites and flat folders on every item type
- Credit card items (cardholder, number, expiry, security code, PIN)
- One-time codes (TOTP): the secret lives in the login item; codes are computed
  in the Rust core
- Encrypted attachments (10 MiB per file, 100 MiB per account; both are server
  settings) that sync through the server as opaque blobs
- Change master password
- Recovery kit: a random recovery key, downloadable as a PDF, as the last resort
  for a forgotten master password. It is the only recovery path
- Browser extension (Phase 6): Chrome, Brave, Edge and Firefox. Autofill, save and
  update prompts, one-time codes, card fill, quick create and a generator. It signs
  in to the same account on its own and runs the shared Rust core as WASM. See
  `docs/PHASE6_EXTENSION_PLAN.md`

### Platform

- macOS first (code kept cross-platform); Windows/Linux packaging later
- Android app (Phase 7): vault, sync, system autofill and save, generator, and a
  biometric unlock on the phone. Same account and Rust core as the desktop. Plan:
  `docs/PHASE7_MOBILE_PLAN.md`

## Out of scope — v1

- Organizations / sharing
- SSH agent socket (using vault keys from external CLI tools)
- SFTP, port forwarding, session recording
- iOS app (needs a paid Apple Developer account for AutoFill; planned as Phase 9)
- SSH terminal on the phone (planned as Phase 8)
- Web vault (all crypto stays in the desktop client)
- End-user self-hosting (a single operator-hosted instance)
- Server-side password reset (zero-knowledge: the server cannot reset a master
  password; recovery works only with the user-held recovery kit, and the encrypted
  export remains the backup)
- Touch ID and WebAuthn passkeys as unlock methods on the desktop (the master
  password is the only way to unlock there; Touch ID needs a code-signed app, and it
  was dropped). The Android app is the exception: it may unlock with a strong
  biometric under the rules in `docs/SECURITY_MODEL.md`

## Success criteria (Definition of Done)

1. Daily-drivable on macOS: vault, SSH terminal, sync across two devices.
2. Security test suite green: server cannot decrypt, tampered ciphertext rejected,
   fingerprint mismatch blocks, locked vault denies access.
3. A new user can register with email + OTP and sign in on a second device with
   all items already present.
4. Import from Bitwarden/1Password produces a working vault.

## License

TBD — proposed **AGPL-3.0** (prevents closed forks of the client and server). Must
be decided before the first public release.