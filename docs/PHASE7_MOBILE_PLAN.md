# Phase 7: MyVault for Android (vault + autofill)

## Status

| Task | Branch | State |
|------|--------|-------|
| 7.0 docs and security gate | `docs/mobile-plan` | done, merged |
| 7.1 Rust core runs on Android | `chore/android-build` | done, merged |
| 7.2 mobile shell and navigation | `feature/mobile-shell` | done, merged |
| 7.3 onboarding and unlock screens | `feature/mobile-onboarding` | built and run on the emulator; awaiting review |
| 7.4 vault list and item detail | `feature/mobile-vault-list` | built and run on the emulator; awaiting review |
| 7.5 add and edit screens | `feature/mobile-item-editor` | built and run on the emulator; awaiting review |
| 7.6 generator and settings tabs | `feature/mobile-settings` | built and run on the emulator; awaiting review |
| 7.7 biometric unlock | `feature/android-biometric-unlock` | built and run on the emulator; awaiting review |
| 7.8 autofill matching core | `feature/autofill-matching` | built and run on the emulator; awaiting review |
| 7.9 Android AutofillService | `feature/android-autofill` | built and run on the emulator in Chrome; awaiting review |
| 7.10 release build | `chore/android-release` | built and merged |
| 7.11 lock on background and screen off | `feature/android-background-lock` | built; awaiting phase review |

Phase 6 is the browser extension, so the phone work is Phase 7. Later phases, only
when the owner asks: **8** SSH tab on Android (`docs/PHASE8_SSH_ANDROID_PLAN.md`), **9** iOS.

## Context

The Stitch export (`~/Downloads/stitch_secure_vault_password_manager`, the `*_mobile`
screens) shows a phone app: sign in / create account (email, OTP, master password),
a vault list with a bottom tab bar (Vault, SSH, Generator, Settings), a type picker,
add/edit screens for login, credit card, secure note, SSH key and SSH host, and an SSH
terminal. The goal is an Android app that syncs with the desktop and **fills
passwords into other apps and browsers**, and saves new ones.

Owner decisions:

- **Android first.** iOS autofill needs a Credential Provider extension and a paid
  Apple Developer account, which is the signing problem that got Touch ID dropped.
- **Biometric unlock on the phone**, with the master password still required after a
  restart and every 7 days. This is a change to the security model (5E dropped
  biometrics on the desktop); it is recorded in `docs/SECURITY_MODEL.md` first.
- **No SSH tab in v1.** The Android app is vault, autofill, generator and settings.

## What already exists

- A Tauri 2 Android scaffold in `apps/desktop/src-tauri/gen/android/` (commit
  `da36e2f`) with a placeholder `MyVaultAutofillService.kt` that fills fake values.
  It is replaced in 7.9.
- The Rust core and every IPC command. The phone is another synced device and signs
  in with the same `account_*` and `sync_*` commands.
- `crates/myvault-core` (shared crypto, items, TOTP, generator) and the extension's
  matching rules in `apps/extension/src/background/match.ts`. The Android matcher
  follows the same rules (registrable domain by default); 7.8 decides whether it
  lives in `myvault-core` so both clients share it.
- The React app, `src/lib/ipc.ts` (still the only `invoke` caller), `src/components/`
  and the Arctic Slate tokens in `src/styles/tokens.css`.
- `Login.urls` in the item payload, used for matching. No payload change, and
  `crypto::SCHEMA_VERSION` is not bumped.

## Approach

The same Tauri app builds for Android. Rust remains the only place secrets live. React
gets a mobile shell (one column, bottom tabs, full-screen editors) chosen on Android.
The autofill service is Kotlin that never holds the vault: it asks a small Tauri
plugin, backed by Rust, for one login, and only after the user unlocks and picks it.

### Autofill flow

1. `onFillRequest` reads the screen and finds the username and password fields, plus
   the web domain (browsers) or the calling package (apps).
2. It answers with a **locked** dataset: an "Unlock MyVault" row using
   `setAuthentication(IntentSender)`. No secret is in the response.
3. Tapping it opens `AutofillActivity`, which shows the mobile picker (modelled on
   `extension_vault_autofill`). The user unlocks (biometric or master password), sees
   the matches and the domain or app asking, and picks one.
4. React calls `autofill_fill(item_id)`. Rust hands the username and password **only
   to the Kotlin plugin**, which builds the `Dataset` and returns it as
   `EXTRA_AUTHENTICATION_RESULT`. The webview never receives the password.
5. `onSaveRequest` opens the same activity on a save screen. The captured password
   goes from Kotlin to Rust and waits there; React only sees the site and username.

Matching: registrable domain on `urls` (exact host first, then the same registrable
domain); native apps match `androidapp://<package>` entries. An app with no match
suggests nothing on its own; the user searches and picks, and is offered to remember
`androidapp://<package>` on that login.

### Biometric unlock

After a master-password unlock, if the person turned it on, Rust wraps the Vault Key
under a random device key. The device key is encrypted by an Android Keystore AES key
that needs a strong biometric for every use and is invalidated when a fingerprint is
added. The wrapped blob is stored in SQLite `meta` and never leaves the phone. Unlock
runs `BiometricPrompt` with a `CryptoObject`; Kotlin decrypts the device key, hands it
to Rust once, Rust unwraps the Vault Key and zeroizes the device key.

## Tasks

One task, one commit, tests in the same commit. One branch per task, from `develop`.

**7.0 Docs and security gate.** This file, `SECURITY_MODEL.md`, `PROJECT_SPEC.md`,
`ARCHITECTURE.md` roadmap, `AGENTS.md`. **Stop for the owner's approval.**

**7.1 Rust core runs on Android.**
- `cfg(desktop)` the native menu and `arboard`; on Android, copy through
  `tauri-plugin-clipboard-manager` from Rust (still `item_copy_field`, same
  auto-clear). The plugin cannot mark a clip sensitive (Android 13+); that moves to
  the Kotlin plugin in 7.7.
- `reqwest` uses `rustls` (ring, bundled Mozilla roots) on Android only; the desktop
  keeps `native-tls` and the system trust store.
- Application id stays `com.myvault.desktop`. Renaming the Tauri identifier would
  change the desktop's app data folder and hide existing vaults, and a separate
  Android id means a package rename in `gen/android`; revisit before 7.10.
- The SSH commands are still registered on Android. Nothing in the mobile UI calls
  them; 7.2 stops the shell from reaching them and Phase 8 builds the tab.
- `@tauri-apps/api` bumped to `^2.13.0` to match the `tauri` crate, which the Tauri
  CLI requires for mobile builds.
- Done when `pnpm tauri android dev` shows the current UI on an emulator, and tests
  and clippy pass for the host and `aarch64-linux-android`.

**7.2 Mobile shell and navigation.** `src/mobile/MobileApp.tsx`, chosen in `App.tsx`
on Android (`@tauri-apps/plugin-os`). Bottom tabs: Vault, Generator, Settings. Stack
navigation with the Android back button, safe-area insets, 390px layout, 16px margins,
mobile type sizes in `tokens.css`.

Built as: navigation is a reducer (`src/mobile/navigation.ts`), not browser history.
The back button comes from `onBackButtonPress` and leaves the app with `exit` when
nothing is left to close (capability `capabilities/mobile.json`, Android only). Android's
WebView does not report the gesture bar through `env(safe-area-inset-*)` and ignores
view padding, so `MainActivity.kt` turns the system bar, cutout and keyboard insets into
margins on the WebView; the window background fills the bar areas. The Vault, Generator
and Settings screens are placeholders until 7.4 to 7.6.

Found on the emulator, to fix in 7.3: on Android the save dialog returns a `content://`
address, not a path, so `choose_save_path` (`into_path()`) gives nothing and the recovery
kit step treats it as "dialog closed". New accounts therefore cannot finish onboarding.
The kit (and attachment) save has to write through the dialog's URI.

**7.3 Onboarding and unlock screens.** Sign in and Create account, the three steps,
OTP, complexity meter, "Your vault is ready". Reuse the `features/onboarding` and
`features/lock` hooks; only the layout is new, in `src/mobile/onboarding/`.

Built as: no second set of components. The existing screens already work on a phone, so
`features/lock/auth.css` gets a `max-width: 640px` block (flat form, 16px margins, 28px
titles, 48px touch targets, compact footer), which also suits a narrow desktop window.
The real work was the recovery kit: Android's save dialog returns a `content://` address,
so `choose_save_target` keeps the dialog's `FilePath` and `write_target` writes through
`tauri-plugin-fs` on Android (registered there only, with no capability for the webview).
The attachment save uses the same path. Picking a file to attach (`choose_file`) and
import/export still expect a path; they are fixed with the editor in 7.5 and the settings
in 7.6. Run on the emulator: email, code, password, kit saved as a real PDF, vault open,
lock, unlock screen. The first-run step count is 4 (the design shows 3) because the kit is
a required step.

**7.4 Vault list and item detail.** `vault_items_list_mobile`: search, count and sort,
category drawer (All, Favorites, Logins, Cards, SSH Keys, SSH Hosts, Notes, Folders),
detail screen with copy buttons (Rust clipboard) and live TOTP.

Built as: the section, folder, search and sort rules moved out of `VaultShell` into
`features/vault/itemFilter.ts`, which the desktop and the phone both use. The detail
screen is the desktop `ItemDetail`, so copy, reveal, live codes, favourite, delete and
attachments behave the same; `onEdit` and `onConnect` are now optional and the phone
leaves them out until 7.5 (editors) and Phase 8 (terminal). The list stays mounted under
an open item, so the search text and scroll position survive going back. "New item"
is not shown until 7.5.

**7.5 Add and edit screens.** Type picker and editors for the five item types. Reuse
the form logic in `features/items` and `components/ItemParts`.

Built as: the desktop forms are used as they are (`ItemEditor`, `CardForm`, `KeyForm`,
`HostForm`); they already lay out in one column, so `mobile/EditorScreen.tsx` only frames
them. A "+" in the vault app bar opens the type picker (`NewItemScreen`, which reuses
`PickerOption`); the item screen's Edit button opens the same editors. Saving a new item
replaces the picker and form with the item itself, so back returns to the list; saving an
edit returns to the item. The generator is the one inside the login form. File picking
(`choose_file`) now keeps the `FilePath`, so Android's `content://` answer is read through
`tauri-plugin-fs` (size limited to 10 MiB before it is all in memory) and its file name is
taken from the address (`name_from_content_uri`, unit tested). Import and export remain for 7.6.

**7.6 Generator and settings tabs.** Generator; settings for account and sync status,
devices, auto-lock, biometric toggle, "Set MyVault as autofill service"
(`Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE`), change password, recovery kit, sign
out.

Built as: the settings tab reuses the desktop panels (`SettingsPanel` with the recovery kit and
change password, `AccountPanel`, `ImpexPanel`) as three sub-screens on the nav stack, under an
autofill card and a Lock button. The generator tab shares `GeneratorOptions` with the login
editor; its copy goes through a new `generator_copy` command (unlocked vault only, 256
characters at most, the usual clipboard timer). The autofill row is backed by the first
version of the in-tree plugin `src-tauri/plugins/myvault-android/` (Kotlin `MyVaultPlugin`):
`autofillStatus` reads whether the chosen service is MyVault, `openAutofillSettings` opens
`ACTION_REQUEST_SET_AUTOFILL_SERVICE`. The webview cannot call the plugin; the app wraps it
in `autofill_status` and `autofill_open_settings`. 7.7 adds the biometric calls to it. The
card re-reads the status when the window regains focus, because the webview does not report a
visibility change when Android's chooser closes. Exports on Android go through
`vault_export_encrypted_save` and `vault_export_csv_save` (system save dialog and
`write_target`), since a blob download cannot reach a `content://` address; import keeps the
web file input, which Android's picker serves. The placeholder `MyVaultAutofillService` now
offers nothing, so choosing MyVault in Settings cannot fill a made-up login before 7.9.
The biometric toggle is not here yet: it needs the Keystore work in 7.7.

**7.7 Biometric unlock.** Local Tauri plugin `src-tauri/plugins/myvault-android/`
(Kotlin and Rust): `biometric_enroll`, `biometric_unlock`, `biometric_disable`. Rust in
`src-tauri/src/device_unlock.rs`. Tests: wrap and unwrap, wrong AAD, expiry after 7
days, cleared on lock and sign-out, five failures force the master password.

Built as: the rules live in `src-tauri/src/device_unlock.rs` and have no Android in them
(wrap and unwrap, AAD on account and device, the 7-day and 5-failure limits, restart check,
clearing), so they are tested on the host. The Kotlin side (`MyVaultPlugin`) holds only the
Keystore key: AES-256-GCM, `setUserAuthenticationRequired`, strong biometric for every use
(API 30+ `AUTH_BIOMETRIC_STRONG`, no PIN), `setInvalidatedByBiometricEnrollment(true)`,
StrongBox when available. `biometricEnroll` shows the prompt too, so turning the feature on
proves it works. The device key goes between Kotlin and Rust only; the webview calls
`device_unlock_status`, `_enable`, `_disable` and `_unlock` and learns only how it ended.
"Restart" is the phone's `BOOT_COUNT` stored with the record; if either side cannot read it
the record is refused. Wrong attempts are counted from the prompt's `onAuthenticationFailed`
and kept across prompts; the fifth removes the record, as does a phone lockout or a dead key.
A master-password unlock restarts the 7 days and the count; any new master-password wrap
(`write_vault_material`: a change, a recovery, another device's change arriving) and sign-out
(`storage::reset`) remove the record, and a Keystore key with no record is deleted the next
time the status is read. The unlock screen opens the prompt once by itself and keeps a
button. Copies on Android now use `write_secret`, which marks the clip sensitive (13+).
Not done here: locking when the app goes to the background; it stays with auto-lock.
Run on the emulator with a test PIN and fingerprints (removed afterwards): turn on, unlock
by fingerprint with all items intact, wrong fingers turn it off, a second fingerprint kills
the key and the screen says so. A phone restart and the 7-day expiry are covered by unit
tests only.

**7.8 Autofill matching core.** `autofill.rs` (or `myvault-core`): the matcher,
`autofill_candidates` (names and usernames only) and `autofill_fill` (result goes to
the plugin). Table tests: look-alike domains, subdomains, IP hosts, `http:`, package
names.

Built as: `src-tauri/src/autofill.rs` (no Android in it) with `commands/autofill.rs`.
`Request` is what Kotlin read off the screen: the calling package (from the system), the
web domain and scheme, and whether the fields sit in a cross-origin frame. A web domain is
believed only from a package in the shipped browser list (exact names); from any other app
it is dropped and the asker is the app. Matching uses the public suffix list (`psl`, private
suffixes included, as the extension's `tldts` does): exact host first, then the same
registrable domain; IP addresses, `localhost` and bare suffixes match only the same host;
`https` logins never match an `http` page; a missing scheme counts as not secure; `androidapp://`
entries never match a web page and a package matches only itself. `autofill_candidates`
returns names, usernames and why each matched (plus search results when a query is given);
`autofill_fill` re-checks the caution rule (`http` or cross-origin needs `confirmed`), decrypts
in Rust and passes the login to the plugin's `autofillDeliver`, which keeps it in memory for
one use for at most a minute (`FillHandoff`, taken by the 7.9 activity); the webview gets
nothing back. `autofill_remember_app` adds `androidapp://<package>` to a login, taking the
package from the request and checking its shape. Not done here: the Kotlin side that reads the
screen and consumes `FillHandoff` (7.9), and TypeScript wrappers (the picker is 7.9). Addresses
saved in Unicode are not converted to punycode, so they match only if saved as the browser
reports them.

**7.9 Android AutofillService.** Rewrite `MyVaultAutofillService.kt`: field parsing,
locked dataset, `AutofillActivity`, save flow, inline suggestions on Android 11+.
JUnit tests for the field parser; an instrumented test against a sample login screen.

Built as: `FieldParser.kt` reads a plain copy of the view tree (explicit hints, input type,
HTML type and `autocomplete`, then ids and hints as a last resort; search, forgot and
recover fields are skipped) and is covered by 15 JUnit tests. A field's own frame decides
the site, not the top page, and a different top domain marks a cross-origin frame.
`MyVaultAutofillService` answers with one locked dataset ("Unlock MyVault", the domain or
package under it, plus an inline chip on Android 11+) and never a login; it ignores MyVault's
own screens. The row opens `AutofillActivity`, which has no screen and an empty
`taskAffinity` so it stays in the asking app's task: it records the request in
`AutofillSession`, opens MyVault, and when MyVault steps back it takes the login from
`FillHandoff` (once, at most a minute old) and returns it as the dataset, or cancels.
MyVault's React app asks `autofill_pending` on start and on every focus; a fill shows
`FillPicker` (who is asking, the matches, a search box, a "fill anyway" gate for http and
cross-origin, and a confirmation before using a login saved for something else, with "fill
and remember" for apps), a save shows `SaveLogin`. A save request goes through
`SaveCallback.onSuccess(IntentSender)`; the typed password waits in `AutofillSession`
until Rust takes it, once, after unlock, and then lives in the `VaultSession` (wiped by
every lock); React gets the site and username. `autofill_save_confirm` saves a new login
named by the person or updates one with the same username, adding the site or app address.
`FillPicker` and `SaveLogin` are only shown on Android, after the vault is unlocked.
Run on the emulator in Chrome 133 against a local page: the locked row, unlock, picker with
the http warning, fill into both fields and return to Chrome, cancel, and a save prompt
that ended in a saved login with the right username and address. Logcat held none of the
test values. Chrome only exposes forms to another service after
`chrome://flags/#enable-autofill-virtual-view-structure` is enabled and "Autofill using
another service" is chosen in its settings. Not tested: a native app, a phone below Android
11 (no inline chip), and Firefox. Also fixed here: the Android clippy gate failed on code
from the desktop updater, now allowed on Android, and two test settings objects missed
`auto_update_check`.

**7.10 Release build.** Signed APK/AAB with a local keystore kept out of git,
`FLAG_SECURE` on every vault screen, `allowBackup="false"`, install notes in the
README. **Phase gate review.**

Built as: `android:allowBackup="false"`; `FLAG_SECURE` on `MainActivity` in release builds
(debug builds stay capturable, a deliberate choice so the app can be inspected); R8 on, with
keep rules for the plugin package and the two autofill entry points; signing from
`gen/android/keystore.properties` (git-ignored), made by `scripts/android-keystore.sh` with the
key outside the repository. Steps are in `docs/ANDROID_RELEASE.md` and the README. Checked
with a release APK (16.8 MB) and AAB signed with a throwaway key: `apksigner verify` passes,
the manifest has no `debuggable` and `allowBackup=false`, the window reports `SECURE` and
screenshots are black, every plugin command name is still in the dex, and the app starts and
renders with no crash. The release app was not driven through unlock, biometric and autofill
(its window cannot be captured and the webview cannot be inspected); those were run on the
debug build, which differs only in the flags above and R8.
The application id stays `com.myvault.desktop` (see `docs/ANDROID_RELEASE.md`, "Package
name"); renaming is an open decision. The release workflow does not build Android.

## Verification

- Every task: `pnpm --filter @myvault/desktop test lint typecheck` and, in
  `apps/desktop/src-tauri`, `cargo fmt --check`, `cargo clippy --all-targets -- -D
  warnings`, `cargo test`; from 7.1 also `cargo clippy --target aarch64-linux-android`.
- Emulator: create an account, add a login for `example.com`, see it on the desktop.
- Autofill: set MyVault as the autofill service, open Chrome on a test login page and
  a sample app, check the locked row, the biometric prompt (`adb emu finger touch 1`),
  the fill, and saving a new login.
- Security: the password is absent from `adb logcat`, from webview IPC for
  `autofill_fill`, and from screenshots; the vault locks when the app is backgrounded;
  biometric unlock fails after a new fingerprint is enrolled.
