# MyVault browser extension

Chrome, Brave, Edge and Firefox (Manifest V3). It signs in to your MyVault sync server
itself; it does not talk to the desktop app. The crypto is the same Rust core as the
desktop app, compiled to WASM (`crates/myvault-wasm`). Plan: `docs/PHASE6_EXTENSION_PLAN.md`.
Trust boundary: `docs/SECURITY_MODEL.md`.

## Commands

```bash
pnpm --filter @myvault/extension dev            # WXT dev server, loads in Chrome
pnpm --filter @myvault/extension build          # .output/chrome-mv3
pnpm --filter @myvault/extension build:firefox  # .output/firefox-mv3
pnpm --filter @myvault/extension lint:firefox   # web-ext lint on the Firefox build
pnpm --filter @myvault/extension zip            # store package (zip:firefox for Firefox)
pnpm --filter @myvault/extension test           # unit tests
pnpm --filter @myvault/extension wasm           # rebuild the WASM (needs wasm-pack)
```

The server address is fixed at build time: `WXT_MYVAULT_SYNC_URL=https://vault.example.com`
(default `http://127.0.0.1:8000`). See `docs/SELF_HOSTING.md`.

## Layout

```
src/background/   router (checks every message's sender), session (keys, lock), store
                  (IndexedDB ciphertext), sync, items, capture (save prompts), match
src/content/      field detection, fill, the page-side controller, the two frame UIs
src/popup/        popup screens; src/ui/ shared components and tokens
src/entrypoints/  background, content, popup, inline-menu, save-bar
tests/            Vitest;  e2e/  Playwright
```

## End-to-end tests

`pnpm --filter @myvault/extension test:e2e` builds the extension against
`http://127.0.0.1:8765`, starts the real FastAPI server on a temporary SQLite file
(`uv sync --extra dev` once in `apps/server`) and a small fixture website, and drives a
real browser with the extension loaded. The account is the native fixture vault, so it
covers items made by the desktop app. Playwright's Chromium is used; set
`E2E_BROWSER=/path/to/chromium-based-browser` to use another (Brave works). Firefox is
covered by `web-ext lint` and the unit tests, not by this suite.

Not covered by the suite: the auto-lock alarm (unit tested with a fake clock; a real one
takes a minute) and Firefox itself.

## Permissions and why

| Permission | Why |
|---|---|
| `storage` | Settings, the encrypted item mirror, and the session key (`storage.session`, memory only) |
| `alarms`, `idle` | Auto-lock, periodic sync, lock when the system locks |
| `activeTab`, `scripting` | Fill the page you are on after a click or shortcut |
| `contextMenus` | "Fill with MyVault" |
| Host: your sync server | Reach the API without CORS |
| Content script on all sites | Find login, card and code fields; no keys or item lists ever reach it |

Firefox treats host permissions as optional for Manifest V3; the popup asks once
("Allow on all sites").

## Store listing notes

How to submit and update: `docs/EXTENSION_PUBLISHING.md`. Privacy policy draft: `docs/PRIVACY.md`.

- **Single purpose:** fill and save logins, cards and one-time codes from the user's own
  MyVault vault.
- **Data handling (privacy note):** the extension sends the account email, a key derived
  from the master password (never the password itself) and encrypted items to the sync
  server the extension was built for. The server cannot decrypt them. Nothing goes to the
  extension's author or any third party, and there is no analytics or telemetry. The
  master password and vault key stay in the browser's memory (the vault key also in
  memory-only `storage.session` so a worker restart does not force a new sign-in) and are
  cleared on lock, sign-out or browser exit.
- **Remote code:** none. The WASM is bundled, and `script-src 'self' 'wasm-unsafe-eval'`.
- Firefox needs Firefox 142 or newer (it declares `data_collection_permissions`).

## Generating a password

On a sign-up or change-password form, a spark icon sits in each new-password box (a sign-in
form keeps the key). One click makes a 20 character password, fills every new-password box so
a confirm box matches, copies it to the clipboard and saves it as a login for the site in the
vault, then shows a short note in the corner. Another click on the same site replaces that
login's password. The copy is never cleared (the extension has no clipboard permission). If the
site's own save prompt comes later, it sees the login is already there and adds the username
to it instead of offering a second one. While the vault is locked the note asks to unlock it.

## Known limits

No autofill without a click, per-item match modes, passkeys, or Safari. SSH items are
listed but their secrets are never shown here; use the desktop app.
