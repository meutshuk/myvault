# Android: Google Play

Steps to publish MyVault on Google Play, and the copy to paste. Build and signing are in
`docs/ANDROID_RELEASE.md`. Package name: `com.myvault.app`.

## Before you start

1. **Developer account:** play.google.com/console, one-time US$25 fee, ID verification.
2. **Testing gate:** a new *personal* account must run a closed test with at least 12 testers
   (Google may ask for 20) opted in for 14 days before it can apply for production. An
   organisation account skips this. Check the Console's current requirement.
3. **Play App Signing:** accept it when creating the app. Sign the AAB with the upload key from
   `scripts/android-keystore.sh`; Google re-signs for users. Back up the upload keystore.
4. **Privacy policy URL:** `docs/PRIVACY.md` must be on `main` and open without signing in:
   https://github.com/meutshuk/myvault/blob/main/docs/PRIVACY.md

## Build the upload

```bash
cd apps/desktop
MYVAULT_SYNC_URL=https://sync.utsh.uk pnpm tauri android build --aab --target aarch64
```

Raise `tauri.android.versionCode` for every upload (it must always go up). Upload
`bundle/universalRelease/app-universal-release.aab` to a closed-testing track first.

## Store listing

**App name:** MyVault: Password Manager (30 characters at most)

**Short description (80):** Zero-knowledge passwords, cards, notes and SSH hosts with autofill.

**Full description:**
MyVault is a zero-knowledge password manager. Your vault is encrypted on your phone before it
syncs, so the server stores ciphertext only and cannot read your data.

- Logins, credit cards, secure notes, SSH keys and SSH hosts
- Android autofill for apps and browsers
- One-time codes (TOTP)
- Password generator
- Built-in SSH terminal
- Unlock with fingerprint or face; the master password is still required after a restart and
  every 7 days
- Import from Bitwarden and 1Password
- Finds weak and reused passwords on your device, and leaked ones if you turn that on
- No analytics, no ads, no trackers

You need a MyVault account. Create one in the app.

**Category:** Tools (or Productivity). **Contact email:** your support address.

**Graphics:** 512x512 icon, 1024x500 feature graphic, at least 2 phone screenshots. Release
builds block screenshots (`FLAG_SECURE`), so take them from a debug build.

## Console forms

- **Data safety:** collected: email address, user IDs (account), and app content, which is
  encrypted before it leaves the device. Purpose: app functionality and account management.
  Encrypted in transit: yes. Users can delete their account in the app (Settings,
  Account and devices) or at `https://sync.utsh.uk/delete-account`, which is the data deletion
  link the form asks for. Shared with third parties: no. No analytics or ads. The leak check,
  which the person turns on after reading what it sends, asks Have I Been Pwned with 5
  characters of a password's hash; `docs/PRIVACY.md` describes it.
- **App access:** the app needs an account. Create a demo account and give the reviewers its
  email and master password under "All or some functionality is restricted".
- **Autofill:** declare that the app provides an autofill service, and state the single
  purpose: fill logins, cards and codes from the user's own vault.
- **Content rating:** answer the questionnaire; expect "Everyone".
- **Ads:** none. **Target audience:** 18 and over.
- **Government apps, financial features, health:** none.

## Review notes

Password managers get close review. In the notes, explain that the server is untrusted and
stores ciphertext only, that no secret reaches a form before the user unlocks and picks a login,
and give the demo account.
