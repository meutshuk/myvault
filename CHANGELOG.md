# Changelog

All notable changes to MyVault are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/) (before 1.0, a breaking change bumps the minor
version).

## [Unreleased]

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
- Android app: vault, item editor, generator, settings, biometric unlock, autofill in
  browsers, and locking when the app leaves the screen. Releases attach a signed APK and AAB.
