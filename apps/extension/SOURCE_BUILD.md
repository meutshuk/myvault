# Building the extension from source

For Mozilla's add-on review (and anyone who wants to check the store package). This archive is
the whole repository at the release commit. The package is the bundled output of `apps/extension`
plus WASM compiled from `crates/myvault-wasm` (which uses `crates/myvault-core`).

## Requirements

- Node.js 22 and pnpm 9.4 (`corepack enable` picks the version from `package.json`)
- Rust (stable) with the `wasm32-unknown-unknown` target: `rustup target add wasm32-unknown-unknown`
- `wasm-pack`: `cargo install wasm-pack --locked`

## Build

```bash
pnpm install --frozen-lockfile
WXT_MYVAULT_SYNC_URL=https://vault.example.com pnpm --filter @myvault/extension zip:firefox
```

The package is `apps/extension/.output/myvault-extension-<version>-firefox.zip`. The `.wasm`
is built from Rust by the `wasm` script in `apps/extension/package.json` (wasm-pack, then
`scripts/patch-wasm-glue.mjs`). `WXT_MYVAULT_SYNC_URL` is the server the build talks to; it is the
only input that differs between builds, and it appears only in the manifest's `host_permissions`
and in the background script.

The store package was built with the sync server URL named in the listing's notes to the reviewer.
Use that same URL to get a byte-identical result, apart from archive timestamps.
