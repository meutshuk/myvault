# Publishing the browser extension

Browsers update an extension on their own once it is in a store, so the extension has no updater
of its own. Each release does three things for it:

1. The release workflow builds `myvault-extension-<version>-chrome.zip` and `-firefox.zip` with the
   operator's sync URL baked in, and attaches them to the GitHub Release.
2. It attaches `myvault-extension-<version>-sources.zip`, the whole repository at the release
   commit, which Mozilla's reviewers need (the extension is bundled and contains WASM built from
   Rust). `apps/extension/SOURCE_BUILD.md` inside it explains the build, and it was checked to
   rebuild to an identical Firefox package.
3. You upload the two zips to the stores (below). The first submission is by hand because it needs
   your developer accounts; later ones are the same upload with the new zips.

**Never submit a release candidate.** A tag like `v0.2.0-rc.1` builds with the manifest version
`0.2.0` (the suffix goes in `version_name`, which Firefox ignores), so the store would later refuse
the final `0.2.0`. Submit only final tags.

## Before the first submission

- [ ] **Firefox add-on ID.** It is `myvault-extension@myvault.local` (`src/manifest.ts`). It must
      look like an email address or a GUID, need not be a real mailbox, and **can never change**
      once the add-on is listed: users' data and updates are tied to it. Settle it now. Keeping the
      current one also keeps your own test installs (Zen, Firefox) on the same storage.
- [ ] **Privacy policy URL.** Both stores ask for one because the extension handles
      authentication information. `docs/PRIVACY.md` is a draft: read it, change what is wrong, and
      use `https://github.com/meutshuk/myvault/blob/main/docs/PRIVACY.md` (it is on `main` after the
      first release).
- [ ] **Store icon and screenshots.** Chrome: 128x128 icon (in the zip), at least one 1280x800 or
      640x400 screenshot, a 440x280 small promo tile. Firefox: screenshots are optional.
- [ ] **Which sync server?** The store build talks only to the URL it was built with
      (`MYVAULT_SYNC_URL`), so the listing is for your own service. Say so in the description.

## Chrome Web Store (also covers Brave and Edge users)

1. Register at the Chrome Web Store developer dashboard (one-time US$5 fee).
2. **Add new item**, upload `myvault-extension-<version>-chrome.zip`.
3. Listing text: reuse the "Store listing notes" in `apps/extension/README.md`.
   - **Single purpose:** fill and save logins, cards and one-time codes from the user's own
     MyVault vault.
   - **Permission justifications:** `storage` (settings, encrypted item mirror, session key);
     `alarms` and `idle` (auto-lock and sync); `activeTab` and `scripting` (fill the page after a
     click or shortcut); `contextMenus` ("Fill with MyVault"); host permission for the sync server
     (the API); content script on all sites (finds login, card and code fields; it holds no keys
     and is never given item lists).
   - **Remote code:** none. The WASM is bundled and the CSP is
     `script-src 'self' 'wasm-unsafe-eval'`.
   - **Data usage:** collects authentication information (email, a derived key, never the master
     password) and encrypted items, sent to the sync server only; no analytics; not sold; not used
     for unrelated purposes.
4. Submit for review. Reviews of password managers with an all-sites content script can take days.
5. Later versions: upload the new zip as a new package version. Users get it within hours.

## Firefox add-ons (addons.mozilla.org)

1. Create an account at addons.mozilla.org and open the developer hub.
2. **Submit a New Add-on**, choose **On this site** (listed) so it shows in search, or **On your
   own** for a signed file that you distribute yourself.
3. Upload `myvault-extension-<version>-firefox.zip`. When it asks "Do you need to submit source
   code?", answer yes and upload `myvault-extension-<version>-sources.zip`. In the notes to the
   reviewer write: the build instructions are in `apps/extension/SOURCE_BUILD.md`, and the sync
   server URL used for this build (the `MYVAULT_SYNC_URL` of the release).
4. Fill in the listing from the same notes as above. The data-collection answers match the
   manifest's `data_collection_permissions` (required: authentication information).
5. Firefox 142 or newer is required (declared in the manifest).
6. Later versions: upload the new zip and sources to the add-on's **Upload New Version** page.

`web-ext lint` reports no errors and two `UNSAFE_VAR_ASSIGNMENT` warnings in bundled UI code
(`innerHTML` inside the React runtime). Reviewers sometimes ask about them; the answer is that they
are in the bundled library, not in code that handles untrusted HTML.

## Each release

1. Cut the release as in `docs/RELEASING.md`; wait for the workflow to publish it.
2. Download the three extension files from the GitHub Release (the SHA256SUMS file covers them).
3. Upload to Chrome Web Store and to AMO as above.
4. Check the store's reviewed version matches `VERSION` before telling anyone.
