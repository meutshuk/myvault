# MyVault - Security Model

This document is the plan of record for security decisions. Code and plans must not
contradict it. If they do, treat it as a bug in the code or an intentional change
recorded here first.

## Threat model

**We defend against:**

| Adversary | Capability | Consequence |
|---|---|---|
| Compromised/malicious server | Full DB + API control | Learns nothing but ciphertext, metadata (item count/versions/timestamps), and account email |
| Network attacker | TLS interception attempts | No secrets transmitted at all; all payloads already encrypted client-side |
| Disk thief | Reads local SQLite / backups | Only ciphertext; vault unusable without master password |
| Malicious webview content (XSS) | Arbitrary JS in the UI layer | No direct filesystem/network/key access; secrets only via narrow IPC; CSP enforced |
| SSH MITM | Presents wrong host key | Fingerprint mismatch blocks connection by default |

**We do not defend against:**

- A compromised local machine while the vault is unlocked (malware, keyloggers,
  memory inspection). This is inherent to any client-side E2E design.
- Shoulder surfing; users must protect their screen and master password.
- Weak master passwords beyond enforcing a minimum length at creation.

## Cryptographic design

Established primitives only (RustCrypto crates). No custom algorithms, hashes,
KDFs, or RNGs. Randomness comes from the OS CSPRNG via `getrandom`.

### Key hierarchy

```
Master Password
   | Argon2id (salt, versioned params)
   v
Master Key (256-bit)                     [Rust memory only, zeroized on lock]
   |                                      | HKDF-SHA256(info="myvault-auth-v1")
   | AES-256-GCM key wrap                 v
   v                                    Auth Key --> over TLS --> server stores
Wrapped Vault Key blob (local+server)                       argon2id/bcrypt hash of it
   | unwrap on unlock
   v
Vault Key (random 256-bit, per user)     [Rust memory only, zeroized on lock]
   | AES-256-GCM per item
   v
Item ciphertext (local SQLite + server)
```

### Parameters and policy

| Concern | Decision |
|---|---|
| KDF | Argon2id; defaults `m=64 MiB, t=3, p=4`; params + salt stored per-vault and versioned so they can be raised later (upgrade re-wraps, never loses data) |
| Key wrap | AES-256-GCM, AAD = `{purpose:"vault-key-wrap", params_version}` |
| Item encryption | AES-256-GCM; AAD = `{purpose:"item", item_id, item_type, schema_version}`; 12-byte random nonce per encryption operation |
| Nonce safety | Random 96-bit nonces; safe up to ~2^32 operations per key; item counts stay far below this |
| Integrity | GCM authentication tag; tampered ciphertext, wrong key, or wrong AAD must all fail decryption |
| Key lifetime | Master/Vault Keys exist only in Rust memory while unlocked; zeroized on lock (see auto-lock policy) |
| Auth | Server receives only the derived Auth Key, never the master password or anything that can unwrap the Vault Key |
| Sessions | Short-lived access token (JWT) + opaque refresh token, stored hashed server-side, revocable per device |

### Payload versioning

Every encrypted payload includes `schema_version` in its AAD-bound envelope.
Format changes require a version bump, a migration path, and a review of this
document. Encrypted payload formats are never changed casually.

## Policies

| Policy | Default |
|---|---|
| Auto-lock | On idle (5 min), on system sleep/lock. Lock zeroizes keys **and terminates all SSH sessions** (fail closed). |
| Clipboard | Secrets copied in Rust, never through the webview; auto-clear after 45 s where the platform allows |
| Account recovery | No server-side reset: the server cannot re-wrap the Vault Key without the master password. A forgotten master password means a new vault. An optional plaintext hint (opt-in) may be stored and emailed on request. |
| Email verification | Optional (`REQUIRE_EMAIL_VERIFICATION`). The code is a 6-digit OTP, single-use, expiring (10 min), stored only as a SHA-256 hash, and invalidated after five wrong attempts. Verification happens on a static web page that never sees the master password. |
| Auto-sync | Background push/pull every `auto_sync_secs` while the vault is unlocked. The refresh token is wrapped under the Vault Key, so sync cannot run while locked (fail closed). Offline failures are skipped and retried. |
| Logging | Never log secrets, keys, decrypted payloads, terminal I/O, or SSH credentials. Errors surface codes, not secret-bearing messages. |
| Crash/telemetry | No telemetry. No crash reports leave the machine by default. |
| SSH keys | Generated/imported and decrypted only in Rust; used for auth then dropped. Never written outside the encrypted vault; never sent to the server. Generated keys never enter the webview. |
| Host fingerprints | TOFU with an explicit confirmation dialog; changed fingerprint = hard block with no UI override. Trusted keys are stored in the encrypted `ssh_host` item. |
| SSH sessions | PTY I/O stays between Rust and the terminal; never logged. Session count is bounded; host-key decisions time out to deny. All sessions end when the vault locks. |
| Screenshots | Not prevented in v1; documented as a known limitation (OS-level tools exist). |
| Password generator | OS CSPRNG; defaults 20 chars; passphrase mode is planned, not built |

## What the server must never receive

- Master password
- Master Key or Vault Key
- Plaintext items or item metadata beyond ids/versions/timestamps
- SSH private keys, passphrases, hostnames, usernames
- Terminal session data of any kind

Account email, KDF params, the wrapped Vault Key, an optional password hint, and
item ciphertext are the permitted server-side data. Attachment blobs (below) are
ciphertext too.

### Attachments (Phase 5)

Each file is encrypted on the device before upload, as one blob:
`nonce(12) || AES-256-GCM(vault key, file)`, with AAD
`"myvault:attachment:v1:" + attachment_id` so a blob cannot be passed off under
another id. The item payload holds only the metadata (`id`, file name, size, type).

What the server can see: an opaque id, the blob size (the file size plus 28
bytes), the upload time, and how many blobs and how many bytes an account holds.
It cannot see the file name or type, and it cannot tell which item a blob belongs
to, because that link is inside the encrypted item. A blob's size does reveal the
approximate size of the file; that is accepted so the server can enforce a quota.
Blobs are immutable: a changed file is a new blob.

On download the client keeps a blob only if it authenticates under the vault key
with its own attachment id, so the server cannot hand a device another file's blob
or a damaged one and have it stored as the real thing. A device never overwrites a
blob it already holds with a downloaded one. The server is told to delete a blob
only when no live item on this device refers to it.

## Account recovery, hints, and email verification

- There is **no password reset**: the server holds only the wrapped Vault Key and
  cannot re-wrap it without the master password. A forgotten master password
  means a new vault; the server cannot recover the account's ciphertext.
- An optional **master password hint** may be stored server-side in plaintext and
  emailed on request (`POST /auth/hint`). It is account metadata, never vault
  data, and a hint can reveal password patterns — so it is opt-in.
- Optional **email verification** proves control of the account email before
  registration. The verification code is emailed by the server; the master
  password, KDF, and Vault Key wrapping all stay in the desktop client, and the
  web page never receives them.

## React boundary

Plaintext secrets may transit React **only** for display in an unlocked session.
They must never be persisted, logged, embedded in analytics/errors, or retained
after lock. Clipboard operations are the exception path and are handled entirely
in Rust.

## Security testing requirements

Every phase ships tests for its security claims:

- Crypto: roundtrip, tampered ciphertext rejected, wrong key/AAD rejected,
  nonce uniqueness smoke tests
- Vault: locked state denies all operations; lock zeroizes state
- Server: ciphertext-only storage, cross-user isolation (401/403), no plaintext
  fields in the database schema, blob size limits
- SSH: fingerprint TOFU flow, mismatch blocks, key material dropped after auth,
  sessions terminated on lock
- Protocol: version conflicts return 409 and resolve without data loss

## Open items

- Platform-level key storage (macOS Keychain) for release builds; evaluate in
  Phase 4. The vault remains the source of truth either way.
- Memory hardening (`mlock`, `zeroize` on all key types): `zeroize` is required
  from Phase 1; `mlock` evaluated in Phase 4.
