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

Recovery Key R (160-bit random, shown once, held only by the user)
   | HKDF-SHA256(info="myvault-recovery-wrap-v1")   | HKDF-SHA256(info="myvault-recovery-auth-v1")
   v                                                v
Recovery Wrap Key                                Recovery Auth Key --> over TLS --> server stores
   | AES-256-GCM key wrap of the Vault Key                              an argon2id hash of it
   v
Recovery-wrapped Vault Key blob (server only)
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
| Clipboard | Secrets copied in Rust, never through the webview, and marked so clipboard history apps that follow the convention (`org.nspasteboard.ConcealedType` on macOS) skip them; auto-clear after 45 s where the platform allows |
| Account recovery | The only recovery path is the user-held **recovery key** (below). The server cannot reset a master password on its own: it holds a copy of the Vault Key wrapped under a key derived from the recovery key, and cannot open it. Without the master password **and** without the recovery key, the vault is lost. An optional plaintext hint (opt-in) may be stored and emailed on request. |
| Changing the master password | Needs the current password. Re-wraps the same Vault Key under the new password (items are not re-encrypted), signs out every other device, and clears the hint. |
| Email verification | Optional (`REQUIRE_EMAIL_VERIFICATION`). The code is a 6-digit OTP, single-use, expiring (10 min), stored only as a SHA-256 hash, and invalidated after five wrong attempts. Verification happens on a static web page that never sees the master password. |
| Auto-sync | Background push/pull every `auto_sync_secs` while the vault is unlocked. The refresh token is wrapped under the Vault Key, so sync cannot run while locked (fail closed). Offline failures are skipped and retried. |
| Logging | Never log secrets, keys, decrypted payloads, terminal I/O, or SSH credentials. Errors surface codes, not secret-bearing messages. |
| Crash/telemetry | No telemetry. No crash reports leave the machine by default. |
| SSH keys | Generated/imported and decrypted only in Rust; used for auth then dropped. Never written outside the encrypted vault; never sent to the server. Generated keys never enter the webview. |
| Host fingerprints | TOFU with an explicit confirmation dialog; changed fingerprint = hard block with no UI override. Trusted keys are stored in the encrypted `ssh_host` item. |
| SSH sessions | PTY I/O stays between Rust and the terminal; never logged. Session count is bounded; host-key decisions time out to deny. All sessions end when the vault locks. |
| Screenshots | Not prevented in v1; documented as a known limitation (OS-level tools exist). |
| Password generator | OS CSPRNG; defaults 20 chars; passphrase mode is planned, not built |
| Trash | Items stay encrypted in the vault for 30 days, on every device, then become tombstones. An item in the trash can be looked at, but it is never filled, never used for an SSH connection and never changed until it is restored; this is checked where the secret is read, not only in the list. The server cannot see that an item is in the trash. |
| Deleting for good | The item is marked deleted and leaves every app, but its last ciphertext, old passwords included, stays in the database of the server and of each device until the account is deleted or the device signs out. Only the Vault Key opens it. |
| Opening a website | "Open" on a login names the item and which of its saved websites to open (`item_open_website`); the address itself never comes from the webview. Rust opens it in the default browser only if the vault is unlocked, the item is not in the trash, and the address is `http` or `https` with no user name or password in it. An `http` address is marked as not protected. |
| Old passwords | The last 10 passwords of a login are kept inside its encrypted payload, so a changed password can be looked up. Lists and item views carry only the dates; one password at a time is given out, by its date, when the person asks to see or copy it. They can be cleared per login. The CSV export leaves them and the trash out; the encrypted backup keeps both. |
| Password check | Runs in Rust on the device (`security_check`, `myvault_core::audit`). The webview gets item ids and kinds of problems, never a password. Trashed items are left out. Weakness is judged by `zxcvbn`; the list of sites that support one-time codes ships with the app, so nobody is asked about a site. Ignored warnings are kept in the item's encrypted payload. |
| Leak check | Off until the person turns it on, per device. It is the only thing derived from the vault that goes to anyone but the sync server: see "Leak check" below. |

## Leak check

The leak check asks [Have I Been Pwned](https://haveibeenpwned.com/API/v3#PwnedPasswords) whether a
password is in a known leak (`leaks.rs`, desktop and Android).

- **Off by default.** Turning it on is what creates its record on the device. The screen says what is
  sent before the button. Without the record no request is made.
- **What is sent:** the first 5 characters of the SHA-1 hash of each distinct password, one HTTPS
  request each, sorted by hash. No account, item, website, cookie or key goes with it, and it does not
  pass through our server. About a thousand leaked passwords share any 5 characters, so the reply
  lists them all and the comparison happens on the device.
- **What the service can learn:** the device's IP address, that it uses MyVault (the user agent),
  roughly how many distinct passwords there are, and those 5 characters (20 bits) of each hash. Not the
  password, whether it was found, or what it is for. Replies are padded, so their size says nothing to
  someone watching the network.
- **When:** new passwords when they are saved or arrive by sync, and all of them after 7 days, while
  the vault is unlocked. These requests do not count as activity, so they never delay auto-lock.
- **What is kept:** the full hashes and answers, in one record encrypted with the vault key. It does
  not sync. Signing out or turning the check off deletes it.
- **Failure:** an unexpected reply is an error, never "not leaked".
- SHA-1 is the service's lookup format here. MyVault protects nothing with it.

## What the server must never receive

- Master password
- Master Key or Vault Key
- The recovery key, or the key it wraps the Vault Key under
- Plaintext items or item metadata beyond ids/versions/timestamps
- SSH private keys, passphrases, hostnames, usernames
- Terminal session data of any kind

Account email, KDF params, the wrapped Vault Key, an optional password hint, and
item ciphertext are the permitted server-side data. So are the recovery key's
argon2id hash, the Vault Key wrapped under the recovery key, and the date the
recovery key was made. Attachment blobs (below) are ciphertext too.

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

## Recovery key and changing the master password (Phase 5)

A recovery key is the last resort for a forgotten master password. It works like
an emergency kit: the app makes it, shows it once, and offers a PDF to print or
store offline. The person keeps it; MyVault cannot show it again.

**The key.** `R` is 20 random bytes (160 bits) from the OS CSPRNG, written as
Crockford base32 in eight groups of four: `MV1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`.
Reading it back ignores case, dashes and spaces, and treats `O` as `0` and `I`/`L`
as `1`, so a printed key survives typing mistakes. Two keys come out of `R` by
HKDF-SHA256 with different `info` strings, `myvault-recovery-wrap-v1` and
`myvault-recovery-auth-v1`. No Argon2 is used here: `R` already has 160 bits of
entropy, so stretching adds cost and no strength.

**What is stored.** The Vault Key is wrapped with AES-256-GCM under the wrap key
(random 12-byte nonce, AAD `myvault:recovery-wrap:v1`). The server stores that
blob and its nonce, an argon2id hash of the auth key (the same hasher as
`auth_hash`), and the creation date. It never receives `R` or the wrap key, and
cannot unwrap the blob. Someone who copies the whole database would have to guess
a 160-bit key to use it. One recovery key is active at a time.

**Setting one up.** Every new account must save a kit before it can continue.
Existing accounts get a warning in Settings until they make one
(`GET /auth/recovery` says whether the account has a key and when it was made).
Making or replacing a key needs the master password, checked by the server
(`PUT /auth/recovery` takes the current auth key). The new key is generated in
Rust and held there, not active, until the kit has been saved and the person
confirms; only then is it sent to the server and the old one replaced.

**Using it.** On the sign-in and lock screens, "Forgot master password?" asks for
the account email and the key. `POST /auth/recover/start` returns the wrapped Vault
Key only if the hash matches; the app unwraps it in Rust and asks for a new master
password. `POST /auth/recover/complete` then replaces the master-password wrap, the
KDF parameters and the auth hash, **replaces the recovery key with a new one**, signs
out every device, clears the hint, and returns tokens for the device doing the
recovery. The old key stops working, and the app makes the person save the new kit
before it unlocks.

**The Vault Key does not change.** Recovery and a password change both re-wrap the
same Vault Key, so no item is re-encrypted and no data is lost. The consequence is
a known limit: a person who already holds a copy of the old wrapped Vault Key and
learns the old master password can still open the vault, and signing out a device
does not take back a Vault Key that device already held. Changing the password
protects against future use of the old password with the server's current copy; it
is not a key rotation. A full re-key is a different feature.

**Safeguards.**

- All the new endpoints sit under `/auth/`, so they share the `auth` rate limit.
- `recover/start` answers an unknown email, an account with no recovery key and a
  wrong key with the same `401`, after the same hashing work, so it does not reveal
  which accounts exist or have a key.
- A password change or a recovery emails the account owner when mail is configured.
  The change is not held back if mail is down.
- Changing the password or recovering signs the other devices out on the server, so
  they stop syncing, but a device is a local copy: it keeps its vault, which still
  opens with the old master password until the person signs out there and signs in
  again with the new password. The server cannot reach into a device to change that.
- A pending recovery key lives in Rust memory as a `Zeroizing` value and is cleared
  on lock, on sign-out, once activated and after 15 minutes. It is held with the
  unlocked session itself, so every way of locking clears it. A recovery session
  (after the key was accepted, before the new password is set) is also memory-only
  and expires after 10 minutes.
- Along with a pending key, Rust holds the auth key derived from the master password
  when the key was made (never the password), so that activating it later needs no
  second prompt. It is cleared with the key.
- The kit file is created readable by its owner only (mode `0600` where the system
  has file modes). A recovery key that was shown but never activated changes nothing
  on the server: leaving halfway keeps the old key.
- A reset runs with the vault locked, in two steps, and changes nothing until the
  second. A device that holds a different vault than the account's is refused at the
  first step (and checked again before the second), because the reset would strand its
  items; whether it is the same vault is decided by the Vault Key opening a local item,
  as for sign-in. The server swaps the password material, the recovery key and every
  device's sign-in in one request, so a dropped connection leaves both sides as they
  were and the checked key is still held for a retry. A refusal at that point means the
  key was spent in between, and it is forgotten.
- After a reset the new recovery key is held as a pending key marked as already on the
  server, and the vault opens only once its kit has been saved. If the vault locks or
  the 15 minutes pass first, that key is gone and the old one is already spent, so the
  person unlocks with the new password and makes a new kit in Settings. The app says
  so, and does not claim the old kit still works.
- The key reaches the UI only to be shown to the person, in an unlocked session or
  during setup. React must not store, log or keep it after the screen closes. The
  PDF is made in Rust and written through a native save dialog called from Rust,
  so the webview never builds or touches the file.

## Account hints and email verification

- An optional **master password hint** may be stored server-side in plaintext and
  emailed on request (`POST /auth/hint`). It is account metadata, never vault
  data, and a hint can reveal password patterns — so it is opt-in.
- Optional **email verification** proves control of the account email before
  registration. The verification code is emailed by the server; the master
  password, KDF, and Vault Key wrapping all stay in the desktop client, and the
  web page never receives them.

## Deleting an account (Phase 9)

- **In the app** it takes a signed-in device and the master password, sent as the derived auth
  key, as for a password change. The server deletes every row in one transaction, and only then
  does the device clear its own copy.
- **On the web** it takes the mailbox only, because the page is for people who lost the app or
  the password. The page never asks for the master password. Links are random, hashed at rest
  and work once; their token follows the `#`, so it is not in access logs; and opening one does
  nothing until its button is pressed.
- **Accepted risk:** someone who controls the mailbox can start a deletion and hide the notice.
  The 7-day wait and the cancel link limit this but do not remove it. They never get any vault
  data, and devices keep their local copy.
- **Other devices are not wiped** when the server says the account is gone. If they were, a
  hostile server could erase vaults. The browser extension does drop its copy when its session
  is refused, as it did before.

## Browser extension (Phase 6)

The extension is a second client, next to the desktop app. It signs in to the same
sync server with the same account and keeps its own device record. It is a new
trust boundary: the browser is a weaker place to hold keys than the Rust core, so
this section limits what it may hold and do. Plan: `docs/PHASE6_EXTENSION_PLAN.md`.

### Where crypto and keys live

- All cryptography in the extension runs in the shared Rust core (`myvault-core`,
  RustCrypto) compiled to WASM. No second implementation in JavaScript, and no
  WebCrypto or JS Argon2 for vault data. The desktop app uses the same crate, so the
  key hierarchy, AAD strings and payload formats are identical.
- The master password and Master Key exist only inside the WASM call that unlocks the
  vault, and are zeroized before it returns. React, the content script and the page
  never see them.
- The Vault Key lives in WASM memory in the background context. To survive the
  browser stopping an idle background worker, a copy is kept in `storage.session`
  (memory only, never written to disk, cleared when the browser exits, not exposed to
  content scripts). Lock, sign-out, auto-lock and idle-lock clear both.
- `storage.local` and IndexedDB hold only what the server already holds: item
  ciphertext, nonces, versions, KDF params, the wrapped Vault Key, the sync cursor
  and the device id. The refresh token is wrapped under the Vault Key, as on desktop.
  Settings (auto-lock time, never-save sites) hold no secrets.
- The sync server URL is fixed at build time and is not entered in the UI.
- **SSH private keys and passphrases never reach JavaScript.** The WASM core returns a
  redacted view of `ssh_key` items. SSH items are listed only, and are opened in the
  desktop app.
- Editing an item is a patch on the decrypted JSON, so fields the extension does not
  know about survive. `crypto::SCHEMA_VERSION` is never bumped.

### Threats

| Adversary | Capability | What stops it |
|---|---|---|
| Malicious or compromised web page | Runs JS in the page, reads the page DOM, plants hidden fields, tries to message the extension | The page gets no item list and no keys. The inline menu and save bar are extension-origin iframes the page cannot read. The page only receives the one credential the user asked to fill, only if the frame's origin matches the item |
| Compromised content script | Runs in the isolated world of any page | Content scripts hold no keys and cannot decrypt. The background checks every message by sender: origin comes from the sender, never the payload. It can list, search and fill only through the narrow messages below |
| Other extensions | Message ours or read shared browser storage | Ours accepts messages only from itself. `storage.session` and `storage.local` are unreadable by other extensions. IndexedDB holds ciphertext only |
| Disk thief | Reads the browser profile | Only ciphertext, the wrapped Vault Key and the wrapped refresh token. The profile has nothing to unlock the vault without the master password |
| Phishing page that looks like a known site | Gets the user to fill on a look-alike domain | Fill matches on the registrable domain from the public suffix list. The exact host, not a substring, decides. Cross-site iframes and `http:` pages ask first |
| Compromised local machine while unlocked | Malware, memory inspection, a debugger on the browser | Not defended, same as the desktop app |

### Messages from content scripts

A content script may send only: report whether the vault is locked and how many items
match this frame, ask for a fill after the user's gesture on our iframe, report a
captured form submit, ask for a generated password after a click on the generate icon,
and ask to open the popup. It can never list, search, read or export items. The popup and our iframes use a separate set of messages that the
background accepts only from the extension origin.

### Autofill policy

| Policy | Default |
|---|---|
| Fill on page load | Off. A fill needs a user action (inline menu click, popup Autofill, keyboard shortcut, context menu). Opt-in setting with a warning |
| Matching | Registrable domain by default (public suffix list). Stricter modes: exact host, exact URL |
| Extra confirmation before fill | The page is `http:`, the form is in a cross-origin iframe, or the field is hidden or zero-size |
| Cards | Filled only from the inline menu or popup, never automatically |
| One-time codes | Filled only on the next page after a fill from the same item on the same site, within 5 minutes. Otherwise the user copies it |
| Save and update prompts | Shown by an extension iframe. Pending credentials sit in `storage.session` per tab for at most 2 minutes. The password is never sent back to the page. "Never for this site" is stored |
| Generated passwords | The spark icon in a sign-up or change-password box makes a 20 character password in the WASM core, in the background, only after a click the browser reports as the person's own (`isTrusted`). The background saves it at once as a login for the page's origin (named and iconed like a captured one) and replies to the page with a token, not the password. The page redeems the token like any other fill: one use, bound to the tab and frame, 15 seconds. A second click in the same tab and site within 30 minutes replaces that login's password instead of adding another. If the vault cannot store it the page still gets the password and is told so. The password is copied from the page's content script after the click and, like every copy in the extension, is never cleared. A locked vault makes and shows nothing |
| Page DOM | Extension UI is built with `textContent` or React, never `innerHTML` with vault or page data |
| Site names and icons | A login saved from a page is named after the site (what the page calls itself, else its registrable domain). The page's own short text is only ever a label: the background cleans and caps it. The icon is read by the content script from the page the person is already on, only from that page's own origin and without cookies, so no third party learns which sites are in the vault. It is drawn to a 32x32 PNG and stored inside the encrypted item. The background and the core both accept only a small PNG `data:` URL, so a bad icon is dropped and cannot stop a save. It is cosmetic: nothing is ever matched, filled or trusted by it |

### Other extension policies

| Policy | Default |
|---|---|
| Auto-lock | 15 min by default (1, 5, 15, 60 min, or when the browser exits). Also locks when the system locks or goes idle. Lock zeroizes WASM keys and clears `storage.session` |
| Copying from the list | The list holds no passwords. Pressing a copy button asks the background for that one item, copies the one value and drops the rest |
| Opening a website | "Open" makes a new tab, only for a saved `http` or `https` address with no user name or password in it |
| Clipboard | The extension does not clear the clipboard (it has no clipboard permission). A copied secret, including a password made by the generate icon, stays there until the user copies something else. This is weaker than the desktop's Rust clipboard (which clears after 45 s) and is a known limitation |
| Revoked device | A password change on any device revokes the others. A 401 on refresh signs the extension out, wipes local data and asks for a full sign-in |
| Logging | Never log secrets, keys, decrypted payloads or form values |
| Telemetry | None |

### Security tests for the extension

- Core: round-trip with desktop-produced ciphertext in both directions (fixtures),
  wrong key or AAD rejected, patch keeps unknown fields and cannot change the item
  type, SSH secrets absent from redacted views
- Router: a content script cannot list, search or fill for another origin
- Sync: pagination past the server page size, 409 gives a conflict copy, tombstones
  applied, 401 on refresh signs out
- Page isolation: a hostile fixture page cannot read the inline menu or save bar,
  cannot message the extension, and hidden fields do not get filled
- Storage: only ciphertext and wrapped keys in `storage.local` and IndexedDB; no
  secrets in the console

## Android app (Phase 7)

The Android app is another client on the same account. It is the same Tauri app with
the same Rust core, so the key hierarchy, AAD strings and payload formats do not
change. Plan: `docs/PHASE7_MOBILE_PLAN.md`. This section is a **change to the model**:
it adds a biometric unlock (5E dropped one on the desktop) and an operating-system
autofill service, which is a second trust boundary.

### Biometric unlock (Android only)

| Item | Decision |
|---|---|
| Opt-in | Off until the person turns it on in Settings, after a master-password unlock |
| What is stored | In SQLite `meta`: the Vault Key wrapped with AES-256-GCM under a random 256-bit **device key** (AAD `myvault:device-unlock:v1` + account id + device id), plus a Keystore-encrypted copy of the device key. Never sent to the server or into backups |
| Keystore key | AES-256-GCM in the Android Keystore (StrongBox when present), `setUserAuthenticationRequired(true)` with per-use authentication, **Class 3 / `BIOMETRIC_STRONG` only** (no device PIN fallback), `setInvalidatedByBiometricEnrollment(true)` |
| Unlock | `BiometricPrompt` with a `CryptoObject`. Kotlin decrypts the device key and passes it to Rust once. Rust unwraps the Vault Key, zeroizes the device key and opens the vault |
| Master password still required | After a device restart, 7 days after the last master-password unlock, after 5 failed biometric attempts, when a fingerprint or face is added or removed (the Keystore key is invalidated), after a password change or recovery, and after sign-out |
| What it does not change | The master password stays the root of trust and the only way to recover. Lock zeroizes the Vault Key and deletes nothing else. Turning biometrics off, or signing out, deletes the wrapped blob and the Keystore key |
| What it does not defend | A rooted phone or malware that can use the Keystore while the person authenticates; someone who can make the owner authenticate. Same class as "compromised local machine while unlocked" |

### Autofill service

The service runs in our process but is driven by what other apps put on screen, so
every input to it is untrusted.

- **No secrets before the person acts.** The fill response has only a locked row.
  Usernames and passwords are never in the `FillResponse`, in logs or in intents,
  until the person has unlocked and picked a login.
- **Passwords skip the webview.** `autofill_fill` returns the credential to the Kotlin
  plugin, not to React. React only sees names, usernames and the site or app asking.
  Same for saving: a captured password goes from Kotlin to Rust and stays there until
  the person confirms; React gets the site and username.
- **Web matching.** A web domain is trusted only when the request comes from a known
  browser package (a list shipped in the app: Chrome, Firefox, Brave, Edge, Samsung
  Internet, Vivaldi, Opera, DuckDuckGo). From any other app the domain is ignored and
  the person must pick manually. Matching is on the **registrable domain** from the
  public suffix list, never a substring; an `http:` page, or a form in a cross-origin
  frame, asks for an extra confirmation first.
- **App matching.** The calling package comes from the system. A login matches only if
  it lists `androidapp://<package>`. An unmatched app suggests nothing; the person
  searches, and the app says which package is asking.
- **Always shown.** The picker shows the domain or package and the app name that is
  asking, so a look-alike is visible.
- **Cards and one-time codes.** Not filled by the service in v1. Cards and TOTP are
  copied from the app, as on the desktop.
- **Screen and storage.** `FLAG_SECURE` on every vault screen (screenshots and the
  recents thumbnail are blocked), `allowBackup="false"`, the clipboard marked
  sensitive on Android 13+ and cleared after 45 s, and no secret or form value in
  `logcat`.
- **Locking.** The vault locks when the app goes to the background after a timeout
  (default 1 minute; right away, 1, 5 or 15 minutes, or never) and on sign-out. The
  screen turning off always locks, whatever the setting says, and so does the 5 minute
  idle timer. An unlock for autofill follows the same timer. Built: the plugin keeps time
  from the activity's stop (`SystemClock.elapsedRealtime`, so it counts while the phone
  sleeps) and a receiver sees `ACTION_SCREEN_OFF`; Rust polls once a second, decides
  (`lifecycle.rs`) and locks. If the person returns after the limit and the vault is
  still open, an opaque cover hides the webview until Rust has locked and the lock
  screen has drawn. Tested on the emulator and by unit tests; not tested on a phone
  with a real lock-screen timeout.

### SSH on the phone

The SSH tab (Phase 8, `docs/PHASE8_SSH_ANDROID_PLAN.md`) adds no trust boundary. It uses the
desktop's commands: `ssh_connect` takes a host item id only, keys stay in Rust, a new host
key needs the person's confirmation, a changed one is a hard block, and every session ends
when the vault locks (idle, background or screen off). The extra-keys row only turns taps
into bytes (Esc, Ctrl+key, arrows) and sends them down the same `terminal_write` path as
typing. Paste reads the clipboard with the webview's own API after a tap; nothing is ever
copied out of a terminal, because clipboard writes stay in Rust and no command copies
terminal output.

### Threats

| Adversary | Capability | What stops it |
|---|---|---|
| Malicious app on the phone | Draws a fake login screen, claims a site's name | Web domains are trusted only from known browsers; apps match only by package; the picker names who is asking |
| Look-alike site | Fills on `examp1e.com` | Registrable-domain match; the domain is shown |
| Another app reading our process | Intents, screenshots, recents | Locked-only response, `FLAG_SECURE`, no exported activity beyond the autofill entry, intents carry ids and never secrets |
| Stolen locked phone | Disk access | Ciphertext and wrapped blobs only; the device key cannot be used without a strong biometric |
| Stolen unlocked phone | Uses the app | Auto-lock on background and screen lock; not defended beyond that |
| Biometric change by an attacker who knows the PIN | Enrols their own fingerprint | The Keystore key is invalidated, so the master password is needed |

### Security tests for the Android app

- Core: wrap and unwrap round trip, wrong AAD or key rejected, expiry after 7 days,
  five failures force the master password, lock and sign-out clear the blob
- Matcher: look-alike domains, subdomains, IP hosts, `http:`, unknown browsers, package
  names, no suggestion for an unmatched app
- Plugin: `autofill_fill` result never appears in the webview IPC, the log or the
  intent extras
- Device: password absent from `logcat` and screenshots; backgrounding locks
- SSH: a screen-off lock ends the session on the server side too; a changed host key
  blocks with nothing sent (both run on the emulator against a throwaway `sshd`)

## Desktop updates

The desktop app updates itself from GitHub Releases. The trust chain is the signature, not
the download host:

- `tauri.conf.json` fixes one feed URL (`.../releases/latest/download/latest.json`) and the
  public half of the updater key. Rust refuses any update whose file does not verify against
  that key, so a compromised GitHub account or CDN cannot push code without the private key.
- The private key lives only with the owner and in the repository's GitHub secrets
  (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`). Losing it strands
  every installed copy (they would need a manual reinstall); leaking it lets an attacker ship
  code to every desktop. Rotating it also needs a manual reinstall.
- The webview gets no `updater:*` permission. It can call only `update_check` and
  `update_install`, which take no arguments: what is installed is what the signed feed says,
  never a URL or file from JavaScript.
- Installing locks the vault and ends SSH sessions before the restart (fail closed).
- A check sends GitHub the device's IP address and the app's version, nothing from the vault.
  `auto_update_check` (Settings, on by default) controls the check at launch.
- MyVault Beta has its own identifier, vault, sync server and feed
  (`.../releases/download/beta/latest.json`). It is signed with the same key, so the feeds are kept
  apart by the URL fixed in each build, not by the key. `pnpm dev` also has its own identifier and
  never opens the real vault.
- Android has no updater: the commands answer "nothing to install" there.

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
- Password check: its reply holds no password; a leak request carries exactly 5 characters of the
  hash and nothing that identifies the account; nothing is asked while the leak check is off
- Protocol: version conflicts return 409 and resolve without data loss

## Open items

- Platform-level key storage (macOS Keychain) for release builds; evaluate in
  Phase 4. The vault remains the source of truth either way.
- Memory hardening (`mlock`, `zeroize` on all key types): `zeroize` is required
  from Phase 1; `mlock` evaluated in Phase 4.
