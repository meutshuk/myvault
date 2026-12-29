import { buildManifest, syncHostPattern } from "../src/manifest";

describe("manifest", () => {
  it("only reaches the sync server", () => {
    const manifest = buildManifest({ browser: "chrome", syncUrl: "https://vault.example.com/api" });
    expect(manifest.host_permissions).toEqual(["https://vault.example.com/*"]);
    expect(manifest.host_permissions).not.toContain("<all_urls>");
  });

  it("keeps the port of a local server", () => {
    expect(syncHostPattern("http://127.0.0.1:8000")).toBe("http://127.0.0.1:8000/*");
  });

  it("allows WebAssembly on extension pages and nothing else unsafe", () => {
    const { content_security_policy } = buildManifest({ browser: "chrome", syncUrl: "http://127.0.0.1:8000" });
    const policy = (content_security_policy as { extension_pages: string }).extension_pages;
    expect(policy).toContain("'wasm-unsafe-eval'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).not.toContain("'unsafe-inline'");
  });

  it("asks for no more permissions than the plan lists", () => {
    const { permissions } = buildManifest({ browser: "chrome", syncUrl: "http://127.0.0.1:8000" });
    expect([...(permissions ?? [])].sort()).toEqual(
      ["activeTab", "alarms", "contextMenus", "idle", "scripting", "storage"],
    );
  });

  it("lets web pages embed only the inline menu and its assets", () => {
    const { web_accessible_resources } = buildManifest({ browser: "chrome", syncUrl: "http://127.0.0.1:8000" });
    const resources = (web_accessible_resources as { resources: string[] }[]).flatMap((entry) => entry.resources);
    expect(resources).toContain("inline-menu.html");
    expect(resources).not.toContain("popup.html");
    expect(resources).not.toContain("background.js");
    expect(resources.some((r) => r.endsWith(".wasm") || r.startsWith("wasm"))).toBe(false);
  });

  it("declares its data collection for Firefox", () => {
    const gecko = buildManifest({ browser: "firefox", syncUrl: "http://127.0.0.1:8000" }).browser_specific_settings?.gecko as unknown as {
      data_collection_permissions: { required: string[] };
      strict_min_version: string;
    };
    expect(gecko.data_collection_permissions.required).toEqual(["authenticationInfo"]);
    expect(Number.parseInt(gecko.strict_min_version, 10)).toBeGreaterThanOrEqual(142);
  });

  it("sets a Firefox add-on id only for Firefox", () => {
    const opts = { syncUrl: "http://127.0.0.1:8000" };
    expect(buildManifest({ browser: "firefox", ...opts }).browser_specific_settings?.gecko?.id).toBeTruthy();
    expect(buildManifest({ browser: "chrome", ...opts }).browser_specific_settings).toBeUndefined();
  });

  it("keeps the real extension's name and icon without a channel", () => {
    const real = buildManifest({ browser: "firefox", syncUrl: "https://sync.example.com" });
    expect(real.name).toBe("MyVault");
    expect(real.icons).toBeUndefined();
    expect(real.browser_specific_settings?.gecko?.id).toBe("myvault-extension@myvault.local");
  });

  it.each([
    ["beta", "MyVault Beta"],
    ["dev", "MyVault Dev"],
  ])("makes %s a separate extension with the same permissions", (channel, name) => {
    const opts = { browser: "firefox", syncUrl: "https://sync-test.example.com" };
    const real = buildManifest(opts);
    const test = buildManifest({ ...opts, channel });
    expect(test.name).toBe(name);
    expect(test.action?.default_title).toBe(name);
    expect(test.icons).toHaveProperty("128", `icon-${channel}/128.png`);
    expect(test.browser_specific_settings?.gecko?.id).toBe(`myvault-extension-${channel}@myvault.local`);
    expect(test.permissions).toEqual(real.permissions);
    expect(test.host_permissions).toEqual(["https://sync-test.example.com/*"]);
    expect(test.content_security_policy).toEqual(real.content_security_policy);
  });
});
