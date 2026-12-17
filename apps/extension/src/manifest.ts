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
    commands: {
      "fill-login": {
        suggested_key: { default: "Ctrl+Shift+L", mac: "Command+Shift+L" },
        description: "Fill the login for this page",
      },
    },
    // The inline menu is a page of ours shown in a frame inside web pages. A web page can
    // embed it but cannot read it; the background only answers it for the page that opened it.
    web_accessible_resources: [
      { resources: ["inline-menu.html", "save-bar.html", "chunks/*", "assets/*"], matches: ["<all_urls>"] },
    ],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  };
  if (browser === "firefox") {
    manifest.browser_specific_settings = {
      gecko: {
        id: "myvault-extension@myvault.local",
        // data_collection_permissions needs Firefox 140, and 142 on Android.
        strict_min_version: "142.0",
        // What leaves the browser: the email, a key derived from the master password (not the
        // password) and encrypted items, all to the sync server the extension was built for.
        data_collection_permissions: { required: ["authenticationInfo"] },
      },
    };
  }
  return manifest;
}
