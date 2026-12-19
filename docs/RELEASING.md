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
3. **extension** builds the Chrome and Firefox zips and uploads them.
4. **publish** adds `SHA256SUMS.txt` and un-drafts the release. A tag with a suffix
   (`-rc.1`) becomes a pre-release and is never marked "latest".

If any job fails the release stays a draft. Delete the draft and the tag, fix the cause and
tag again.

One-time repository setup (Settings > Secrets and variables > Actions > Variables):

| Name | Kind | Value |
| --- | --- | --- |
| `MYVAULT_SYNC_URL` | variable | the `https://` URL of the sync server. Builds bake it in, and the workflow stops if it is unset or not https. |

The installers are not code-signed by Apple or Microsoft: macOS asks for right-click > Open
on the first launch and Windows shows a SmartScreen notice.

A tag `vX.Y.Z` must match `VERSION` and have a `CHANGELOG.md` section. A pre-release tag
such as `v0.2.0-rc.1` follows the same steps with that string as the version.
