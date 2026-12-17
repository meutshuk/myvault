import type { UserManifest } from "wxt";

type Options = {
  browser: string;
  /** Origin of the sync server this build talks to, e.g. `https://vault.example.com`. */
  syncUrl: string;
};

/** The origin pattern the extension may call: `https://host/*`. */
export function syncHostPattern(syncUrl: string): string {
  const url = new URL(syncUrl);
  return `${url.protocol}//${url.host}/*`;
}

export function buildManifest({ browser, syncUrl }: Options): UserManifest {
  const manifest: UserManifest = {
    name: "MyVault",
    description: "Zero-knowledge password manager: autofill and save logins, cards and notes.",
    permissions: ["storage", "alarms", "idle", "scripting", "activeTab", "contextMenus"],
    // Only the sync server. Pages are reached by the content script, not by fetch.
    host_permissions: [syncHostPattern(syncUrl)],
    action: { default_title: "MyVault" },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  };
  if (browser === "firefox") {
    manifest.browser_specific_settings = {
      gecko: { id: "myvault-extension@myvault.local" },
    };
  }
  return manifest;
}
