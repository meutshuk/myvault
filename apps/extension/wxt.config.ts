import { defineConfig } from "wxt";
import { buildManifest } from "./src/manifest";

// The sync server is fixed when the extension is built, like the desktop app's
// MYVAULT_SYNC_URL. It is not a setting and is never typed into the UI.
const syncUrl = process.env.WXT_MYVAULT_SYNC_URL ?? "http://127.0.0.1:8000";
// "beta" builds MyVault Beta, a separate extension (.github/workflows/beta.yml). `wxt` on its own
// (`pnpm extension:dev`) makes MyVault Dev.
const channel = process.env.WXT_MYVAULT_CHANNEL;

export default defineConfig({
  srcDir: "src",
  modules: ["@wxt-dev/module-react"],
  // Files: myvault-extension-<version>-chrome.zip and -firefox.zip. The source archive for
  // Mozilla's reviewers is made by scripts/extension-sources.sh instead of WXT's own, because
  // WXT's holds only apps/extension and the WASM is built from the Rust crates.
  zip: { name: "myvault-extension", zipSources: false },
  hooks: {
    // WXT fills the toolbar button's title from the popup page, which says MyVault.
    "build:manifestGenerated": (_wxt, manifest) => {
      if (manifest.action) manifest.action.default_title = manifest.name;
    },
  },
  manifest: ({ browser, command }) =>
    buildManifest({ browser, syncUrl, channel: channel ?? (command === "serve" ? "dev" : undefined) }),
});
