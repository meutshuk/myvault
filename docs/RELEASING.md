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

A tag `vX.Y.Z` must match `VERSION` and have a `CHANGELOG.md` section. A pre-release tag
such as `v0.2.0-rc.1` follows the same steps with that string as the version.
