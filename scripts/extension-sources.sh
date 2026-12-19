#!/usr/bin/env bash
# The complete source of this commit, for Mozilla's add-on reviewers (the extension is bundled
# and contains WASM built from crates/, so apps/extension alone cannot be rebuilt).
#
#   scripts/extension-sources.sh [output-dir]      -> myvault-extension-<version>-sources.zip
#
# Build instructions are in apps/extension/SOURCE_BUILD.md inside the archive.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${1:-$root/apps/extension/.output}"
version="$(tr -d '[:space:]' < "$root/VERSION")"
name="myvault-extension-${version}-sources"

mkdir -p "$out"
git -C "$root" archive --format=zip --prefix="myvault-${version}/" \
  -o "$out/${name}.zip" HEAD
echo "$out/${name}.zip"
