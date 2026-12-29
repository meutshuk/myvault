# Changelog

All notable changes to MyVault are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/) (before 1.0, a breaking change bumps the minor
version).

## [Unreleased]

### Added

- Trash: deleting an item moves it to the trash for 30 days. Undo it right away, or restore it later.
  "Delete forever" and "Empty trash" remove it for good. Update MyVault on every device before you
  rely on it: 0.2.3 and older show trashed items as normal ones.
- Security screen, on desktop and Android: finds reused and weak passwords, websites saved with
  `http://`, and logins that could have a one-time code. All on your device. Home shows how many logins
  need attention, lists mark them, and any warning can be ignored.
- Leak check, off until you turn it on: asks Have I Been Pwned whether a password is in a known leak.
  It sends the first 5 characters of the password's SHA-1 hash, never the password.
- Password history: a login keeps its last 10 passwords, with the dates. Show, copy or clear them.
- Home, on desktop and Android: your favorites and what you edited last.
- Copy a username, password, card number, note, public key or one-time code straight from the list,
  and connect to an SSH host from it.
- Open a login's website from the item.
- Sort the list by name, last edited or (desktop and Android) newest.
- Browser extension: several websites on one login, favorites, and one-press adding of the open page.
- An empty vault offers to import from another password manager or add the first item.
- MyVault Beta: a separate Mac app, Android app and browser extension built from `develop`, with its
  own data, sync server and updates, so unreleased changes can be tried beside the real app.

### Changed

- New look on desktop, Android and in the browser extension: slimmer rows so more items fit, item
  actions in one menu, and one design for the editors on all three.
- Leaving an editor with unsaved changes asks whether to save them.
- Android: the tabs are Home, Vault, Generator, SSH and Settings, and folders and types are above the
  list.

### Fixed

- A website saved with `http://localhost` is no longer called unprotected: nothing leaves the computer.
- A list that can't be opened says so, instead of saying the vault is empty.
- Browser extension: no pale or dark box around the login menu and the save prompt on web pages.
- `pnpm dev` no longer opens the installed app's vault. It has its own.
- Desktop and Android: deleting an item that was edited on another device no longer stops sync. The
  edited item comes back instead.
- Desktop and Android: editing an item keeps fields added by a newer version of MyVault.
- Desktop and Android: a change made while a sync is running now reaches your other devices.
- Browser extension: changing or deleting an item while its last change is being sent no longer undoes
  the newer one. Clicking the generate icon twice quickly could leave the site and the vault with
  different passwords.
- Desktop: copied passwords are marked as secret, so clipboard history apps can skip them.

## [0.2.4] - 2026-12-30

### Fixed

- Mac: a downloaded copy is no longer called "damaged". macOS still asks you to allow it the first time,
  under Privacy & Security.

## [0.2.3] - 2026-12-22

### Added

- Delete your account and everything the server holds for it, from Settings on desktop and Android.
  Without the app, ask at `/delete-account` on the sync server; it is deleted 7 days after you
  confirm by email, and you can cancel until then. Update the sync server before the apps.
- Browser extension: Settings links to the account deletion page.
- Sync server: `/health` and the image name show the server's version.

### Fixed

- Sync server: redeploying the stack always builds the new code instead of reusing the old image.
- Android: Settings no longer says autofill suggestions arrive in a later update. They already work.
- Dialogs no longer run off the side of a phone screen when they hold a password field or a long
  email address.

## [0.2.2] - 2026-12-22

### Changed

- The privacy policy now covers the Android app. No changes to the apps themselves.

## [0.2.1] - 2026-12-20

### Fixed

- Android: Settings > Security no longer shows a second scrollbar next to the screen's own.

## [0.2.0] - 2026-12-20

### Added

- Android app: vault, item editor, generator, settings, biometric unlock, autofill in
  browsers, an SSH tab with a terminal, and locking when the app leaves the screen or the
  screen turns off. Releases attach a signed APK and AAB.

### Fixed

- Desktop: the Settings screen no longer shows a second scrollbar, and the top bar stays in
  place while you scroll.

## [0.1.1] - 2026-12-20

No user-visible changes. Published to check that an installed 0.1.0 finds this release and
updates itself from inside the app.

## [0.1.0] - 2026-12-19

First public release.

### Added

- Zero-knowledge vault with Argon2id and AES-256-GCM, kept in local SQLite; auto-lock
  zeroizes keys and ends SSH sessions.
- Logins, secure notes, credit cards, SSH keys and SSH hosts; favorites, folders,
  one-time codes (TOTP) and encrypted attachments.
- Integrated SSH terminal with host-key verification (a changed fingerprint is blocked).
- Account sign-in with email codes, and automatic encrypted sync across devices through the
  FastAPI backend, which only ever stores ciphertext.
- Import and export: Bitwarden JSON, 1Password CSV, encrypted MyVault backup and plaintext
  CSV (with warnings).
- Change the master password, a printable recovery kit, and reset a forgotten master
  password with it.
- Browser extension for Chrome, Brave, Edge and Firefox: sign in, offline unlock, popup,
  inline menu, fill, save and update prompts, one-time codes, cards and a password
  generator.
- The desktop app updates itself from signed GitHub releases (Settings > Updates, with a check
  at launch that can be turned off). Installing locks the vault.
- Installers for macOS (Apple silicon and Intel), Linux and Windows. They are not code-signed by
  Apple or Microsoft, so macOS asks for right-click > Open on the first launch and Windows
  shows a SmartScreen notice.

### Known limits of this build

- It is built for one sync server on a private network (plain `http://`), so it only signs in
  and syncs on that network. A build for a public server needs an `https://` URL in the release
  settings (`docs/RELEASING.md`).

### Not in this release

- The Android app is not built or published yet.
