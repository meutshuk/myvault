#!/usr/bin/env bash
# Makes the key that signs MyVault's Android releases, and tells Gradle where it is.
#
#   scripts/android-keystore.sh [path-to-keystore]
#
# The keystore is created outside the repository (default ~/.myvault-keys/myvault-release.jks)
# and apps/desktop/src-tauri/gen/android/keystore.properties (git-ignored) points at it.
# BACK THE KEYSTORE AND ITS PASSWORD UP SOMEWHERE SAFE. Android only installs an update that
# is signed with the same key, so a lost key means a new app that cannot update the old one.
set -euo pipefail

store="${1:-$HOME/.myvault-keys/myvault-release.jks}"
props="$(cd "$(dirname "$0")/.." && pwd)/apps/desktop/src-tauri/gen/android/keystore.properties"
alias_name="myvault"

if [ -e "$store" ]; then
  echo "$store already exists; not overwriting it." >&2
  exit 1
fi
command -v keytool >/dev/null || { echo "keytool not found. Install a JDK (17)." >&2; exit 1; }

read -r -s -p "Choose a password for the keystore (at least 12 characters): " pass; echo
[ "${#pass}" -ge 12 ] || { echo "Too short." >&2; exit 1; }
read -r -s -p "Repeat it: " again; echo
[ "$pass" = "$again" ] || { echo "They differ." >&2; exit 1; }

mkdir -p "$(dirname "$store")"
chmod 700 "$(dirname "$store")"
keytool -genkeypair -keystore "$store" -alias "$alias_name" -keyalg RSA -keysize 4096 \
  -validity 9125 -storepass "$pass" -keypass "$pass" -dname "CN=MyVault, O=MyVault"
chmod 600 "$store"

umask 077
printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=%s\nkeyPassword=%s\n' \
  "$store" "$pass" "$alias_name" "$pass" > "$props"
echo "Wrote $props (git-ignored). Keystore: $store"
echo "Now back the keystore and its password up."
