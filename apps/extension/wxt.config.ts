import { defineConfig } from "wxt";
import { buildManifest } from "./src/manifest";

// The sync server is fixed when the extension is built, like the desktop app's
// MYVAULT_SYNC_URL. It is not a setting and is never typed into the UI.
const syncUrl = process.env.WXT_MYVAULT_SYNC_URL ?? "http://127.0.0.1:8000";

export default defineConfig({
  srcDir: "src",
  modules: ["@wxt-dev/module-react"],
  manifest: ({ browser }) => buildManifest({ browser, syncUrl }),
});
