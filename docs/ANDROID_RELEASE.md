# Android release

How to build, sign and install the MyVault Android app. Releases are built by hand on a
Mac or Linux machine for now; the GitHub release workflow covers the desktop app and the
extension only.

## One-time setup

- Android Studio's SDK (platform 36, build-tools, NDK 28.2.13676358) and a JDK 17.
- The Rust targets: `rustup target add aarch64-linux-android` (add `armv7-linux-androideabi`,
  `i686-linux-android`, `x86_64-linux-android` for other phones and emulators).
- Environment, for example:

```bash
export ANDROID_HOME=~/Library/Android/sdk
export NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358
export JAVA_HOME=/path/to/jdk-17
# macOS without the Xcode licence accepted:
export DEVELOPER_DIR=/Library/Developer/CommandLineTools
```

## The signing key

```bash
scripts/android-keystore.sh
```

It asks for a password, makes the key outside the repository
(`~/.myvault-keys/myvault-release.jks`) and writes
`apps/desktop/src-tauri/gen/android/keystore.properties`, which git ignores. **Back up the
keystore and its password.** Android installs an update only if it is signed with the same
key, so a lost key means users must uninstall and start over. Never commit either file.
Without `keystore.properties` the release build is unsigned and will not install.

## Build

The sync server is fixed at build time, as on the desktop (`docs/SELF_HOSTING.md`):

```bash
cd apps/desktop
MYVAULT_SYNC_URL=https://vault.example.com pnpm tauri android build --apk --aab --target aarch64
```

Outputs, under `src-tauri/gen/android/app/build/outputs/`:

- `apk/universal/release/app-universal-release.apk`: install directly.
- `bundle/universalRelease/app-universal-release.aab`: for a store upload.

Check the signature with `apksigner verify --print-certs <apk>` (in the SDK's build-tools).

## Releases from CI

Pushing a `vX.Y.Z` tag builds the same signed APK and AAB in GitHub Actions and attaches
them to the release (`docs/RELEASING.md`). It needs the two keystore secrets described
there, and stops before building anything if they are missing. Nothing in CI has built
Android yet, so the first tagged run is also the first test of that job: run it as a
pre-release tag (`v0.2.0-rc.1`) first.

## Install and set up

```bash
adb install -r app-universal-release.apk
```

Or copy the APK to the phone and open it (allow installs from that source). Then, in
MyVault: Settings, turn on **Autofill** and choose MyVault in Android's list, and
optionally Settings, Security, **Unlock with fingerprint or face**.

### Chrome

Chrome shows a third-party autofill service its forms only when asked: open
`chrome://flags`, enable **Enable the setting to provide a virtual view structure for
Autofill**, restart, then Settings, Autofill services, **Autofill using another service**.
(Other Chromium browsers on the supported list behave the same; Firefox needs no setting.)

## What a release build changes

- `FLAG_SECURE` is set on the app's window: no screenshots, screen recordings or recents
  thumbnail. Debug builds leave it off so they can be inspected.
- `android:allowBackup="false"`: no cloud backup or device-to-device copy of the vault.
- R8 shrinks the code; `proguard-rules.pro` keeps the plugin and the autofill entry points.
- Web traffic from the webview is HTTPS only. The Rust sync client is not subject to
  Android's cleartext policy, so a build for a private-network server
  (`MYVAULT_SYNC_URL=http://192.168.x.x:8000`) works.

## Package name

The Android application id is `com.myvault.app` (`applicationId` in
`gen/android/app/build.gradle.kts`). The Kotlin namespace stays `com.myvault.desktop`, and
so does the Tauri identifier, because that names the desktop's data folder and changing it
would hide existing desktop vaults. A build from before the rename (`com.myvault.desktop`)
is a different app to Android: uninstall it, and choose MyVault as the autofill service
again. It was changed before any public release, so no one else has to do this.
