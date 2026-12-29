# Releasing

`VERSION` at the repo root is the one version for the desktop app, the browser extension
and the shared crates. The sync server has its own version and is deployed separately.
Android takes its version from `tauri.conf.json` when Tauri generates the Gradle project.

```bash
node scripts/version.mjs check       # every file matches VERSION (CI runs this)
node scripts/version.mjs set 0.2.0   # write VERSION, both package.json files, tauri.conf.json,
                                     # the three Cargo.toml files and Cargo.lock
```

## Cutting a release

Only when the owner asks. Follows the owner's git workflow:

1. Branch `release/x.y.z` from `develop`.
2. `node scripts/version.mjs set x.y.z`, then in `CHANGELOG.md` rename `[Unreleased]` to
   `[x.y.z] - YYYY-MM-DD` and add a fresh empty `[Unreleased]` above it.
3. Commit `chore(release): x.y.z`. Run the tests.
4. Merge into `main` with `--no-ff`, then `git tag -a vx.y.z -m "MyVault x.y.z"`.
5. Merge `main` back into `develop` with `--no-ff`.
6. `git push origin main develop vx.y.z` (tags by name, never `--tags`).

## What the tag does

Pushing `vX.Y.Z` runs `.github/workflows/release.yml`:

1. **prepare** checks that the tag matches `VERSION`, that `CHANGELOG.md` has a section for it
   (`node scripts/release-notes.mjs vX.Y.Z` prints it), and that a final release is on `main`.
   It then creates a **draft** GitHub Release with those notes.
2. **desktop** builds macOS (Apple silicon and Intel), Linux and Windows installers and
   uploads them to the draft.
3. **android** builds the signed release APK and AAB (arm64) and uploads them. The app takes
   no update feed: people install the new APK over the old one.
4. **extension** builds the Chrome and Firefox zips and the full-source archive Mozilla's
   reviewers need, and uploads them. Getting them into the stores: `docs/EXTENSION_PUBLISHING.md`.
5. **publish** builds the updater feed `latest.json`, adds `SHA256SUMS.txt` and un-drafts the release. A tag with a suffix
   (`-rc.1`) becomes a pre-release and is never marked "latest".

If any job fails the release stays a draft. Delete the draft and the tag, fix the cause and
tag again.

## Beta builds

MyVault Beta is for trying `develop` before a release. It is a separate app: it installs beside
MyVault and has its own data, account and sync server.

| | MyVault | MyVault Beta | MyVault Dev |
| --- | --- | --- | --- |
| Comes from | a `vX.Y.Z` tag on `main` | every push to `develop` | `pnpm dev` |
| Desktop id | `com.myvault.desktop` | `com.myvault.beta` | `com.myvault.dev` |
| Android id | `com.myvault.app` | `com.myvault.app.beta` | - |
| Icon | light | red | red with a DEV badge |
| Sync server | `MYVAULT_SYNC_URL` | `MYVAULT_BETA_SYNC_URL` | `.env.dev`, on your computer |
| Updates from | the latest release | the `beta` pre-release | nothing |

Pushing to `develop` runs `.github/workflows/beta.yml`, except when only Markdown files or `docs/`
changed. It runs every test in `ci.yml` and builds for macOS (Apple silicon), Android and the
browser extension. If all of that passes, it replaces the files of one rolling pre-release:
<https://github.com/meutshuk/myvault/releases/tag/beta>. To build again without a push, use
Actions > Beta > Run workflow on `develop`.

- **Version:** after 0.2.3, beta build 41 is `0.2.4-beta.41` (`scripts/version.mjs beta 41`). It is
  set during the build and never committed.
- **Mac:** open the `.dmg` once. macOS blocks the first launch: System Settings > Privacy &
  Security > Open Anyway. After that it updates itself. If macOS says "damaged" instead, with no Open
  Anyway, the app was built without `bundle.macOS.signingIdentity` in `tauri.conf.json`. `-` there
  signs it without an Apple Developer account.
- **Android:** install each new APK over the last one.
- **Extension:** unzip and load it by hand each time (`apps/extension/README.md`).
- **Server:** the beta stack in `docs/SELF_HOSTING.md`. The workflow stops if its address is unset or
  is the real server's.
- **"The job was not acquired by Runner":** GitHub had no free Mac. The last beta stays up; use
  "Re-run failed jobs".

The repository is public, so anyone can download a beta. Use a test account in it, not your vault.

### A beta from your own Mac

To try a branch before it is merged, build the Mac app from it. Nothing is published or signed:

```bash
MYVAULT_SYNC_URL=https://sync-beta.example.com pnpm --filter @myvault/desktop tauri build \
  --bundles app --config src-tauri/tauri.beta.conf.json
```

The app is `target/release/bundle/macos/MyVault Beta.app`. It opens the same data as the published
beta. Its version is the one in `VERSION`, so it offers to update itself to the published beta.

### Icons

`node scripts/channel-icons.mjs` makes the red and DEV icons from the drawings of the real one
(`apps/desktop/src-tauri/icons`, `apps/extension/assets`). Run it after changing those, and commit the
result. DEV is on `pnpm dev`, `pnpm extension:dev` and every Android debug build. An Android debug
build is still `com.myvault.app`, so it cannot be installed beside the real app.

## Repository settings

One-time repository setup (Settings > Secrets and variables > Actions > Variables):

| Name | Kind | Value |
| --- | --- | --- |
| `MYVAULT_SYNC_URL` | variable | the sync server URL, scheme and host only (`https://vault.example.com`). Builds bake it in. The workflow stops if it is unset, or is `http://` for anything but a private-network host (`localhost`, `10.x`, `192.168.x`, `172.16-31.x`, `*.local`); such a build only works on that network and the run prints a warning. |
| `MYVAULT_BETA_SYNC_URL` | variable | the beta's sync server, with the same rules. Only `beta.yml` uses it. |
| `TAURI_SIGNING_PRIVATE_KEY` | secret | the updater private key (the file's contents, or its path in a local build). |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | its password. |

### The Android key

The Android jobs need the release keystore made by `scripts/android-keystore.sh`
(`docs/ANDROID_RELEASE.md`). Add it as two secrets; the key uses the keystore's password:

| Name | Kind | Value |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | secret | `base64 < ~/.myvault-keys/myvault-release.jks` (one line) |
| `ANDROID_KEYSTORE_PASSWORD` | secret | the keystore password |
| `ANDROID_KEY_ALIAS` | variable, optional | the alias if it is not `myvault` |

Android installs an update only when it is signed with the same key as the installed app,
so the key must never change or be lost (back it up like the updater key).

### The updater key

Installed apps accept an update only if it is signed with the key whose public half is in
`apps/desktop/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). The key pair was made with:

```bash
pnpm --filter @myvault/desktop tauri signer generate -w ~/.myvault-signing/updater.key
```

Keep `updater.key` and its password somewhere safe and backed up, and never commit them. If the
key is lost or leaked, installed apps cannot be updated any more: ship a new build with a new
public key and have people reinstall by hand.

### How a desktop update reaches people

`tauri.release.conf.json` turns on signed updater bundles for release builds only (a plain local
`tauri build` does not need the key). The desktop jobs upload the installers and the signed
update files. The publish job then builds `latest.json` from them (`scripts/updater-feed.mjs`) and
fails if macOS (both chips), Linux or Windows lacks an update file or signature, before it
un-drafts the release. (tauri-action can write the file itself, but four parallel jobs overwrite
each other's entries.) The app reads `releases/latest/download/latest.json`, so only the newest
**non-pre-release** counts; an `-rc` tag never reaches anyone. Windows builds the NSIS installer
only, because the MSI format cannot carry a pre-release version.

The installers are not code-signed by Apple or Microsoft: macOS asks for right-click > Open
on the first launch and Windows shows a SmartScreen notice.

A tag `vX.Y.Z` must match `VERSION` and have a `CHANGELOG.md` section. A pre-release tag
such as `v0.2.0-rc.1` follows the same steps with that string as the version.
