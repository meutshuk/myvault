// Run with: node --test scripts/updater-feed.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { BETA_PLATFORMS, buildFeed, PLATFORMS } from "./updater-feed.mjs";

const files = [
  "MyVault_aarch64.app.tar.gz",
  "MyVault_x64.app.tar.gz",
  "MyVault_0.2.0_amd64.AppImage",
  "MyVault_0.2.0_x64-setup.exe",
];
const names = [
  ...files,
  ...files.map((f) => `${f}.sig`),
  "MyVault_0.2.0_aarch64.dmg",
  "MyVault_0.2.0_amd64.deb",
  "myvault-extension-0.2.0-chrome.zip",
];
const readSig = (name) => `sig-of-${name}\n`;
const base = { tag: "v0.2.0", repo: "owner/repo", names, readSig, pubDate: "2026-01-01T00:00:00.000Z" };

test("lists every desktop platform with its url and signature", () => {
  const feed = buildFeed({ ...base, notes: "\n- Faster\n" });
  assert.equal(feed.version, "0.2.0");
  assert.equal(feed.notes, "- Faster");
  assert.equal(feed.pub_date, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(Object.keys(feed.platforms).sort(), Object.keys(PLATFORMS).sort());
  assert.deepEqual(feed.platforms["windows-x86_64"], {
    signature: "sig-of-MyVault_0.2.0_x64-setup.exe.sig",
    url: "https://github.com/owner/repo/releases/download/v0.2.0/MyVault_0.2.0_x64-setup.exe",
  });
  assert.match(feed.platforms["darwin-aarch64"].url, /\/v0\.2\.0\/MyVault_aarch64\.app\.tar\.gz$/);
});

test("a pre-release tag keeps its suffix in the version", () => {
  assert.equal(buildFeed({ ...base, tag: "v0.2.0-rc.1" }).version, "0.2.0-rc.1");
});

test("a platform without an update file is an error that names it", () => {
  const without = names.filter((n) => !n.includes("AppImage"));
  assert.throws(() => buildFeed({ ...base, names: without }), /linux-x86_64/);
});

test("an update file without its signature is an error", () => {
  const without = names.filter((n) => n !== "MyVault_x64.app.tar.gz.sig");
  assert.throws(() => buildFeed({ ...base, names: without }), /MyVault_x64\.app\.tar\.gz has no/);
});

test("an empty signature is an error", () => {
  assert.throws(() => buildFeed({ ...base, readSig: () => "  \n" }), /is empty/);
});

test("two candidates for one platform is an error, not a guess", () => {
  const twice = [...names, "MyVault_0.1.9_amd64.AppImage", "MyVault_0.1.9_amd64.AppImage.sig"];
  assert.throws(() => buildFeed({ ...base, names: twice }), /2 update files for linux-x86_64/);
});

test("the installers that are not update files are ignored", () => {
  const feed = buildFeed(base);
  const urls = Object.values(feed.platforms).map((p) => p.url).join("\n");
  assert.ok(!/\.dmg|\.deb|\.zip/.test(urls));
});

const beta = {
  ...base,
  tag: "beta",
  version: "0.2.4-beta.41",
  wanted: BETA_PLATFORMS,
  names: ["MyVault-Beta-0.2.4-beta.41-aarch64.app.tar.gz", "MyVault-Beta-0.2.4-beta.41-aarch64.app.tar.gz.sig"],
};

test("the beta feed has its own version, tag and only the Mac build", () => {
  const feed = buildFeed(beta);
  assert.equal(feed.version, "0.2.4-beta.41");
  assert.deepEqual(Object.keys(feed.platforms), ["darwin-aarch64"]);
  assert.equal(
    feed.platforms["darwin-aarch64"].url,
    "https://github.com/owner/repo/releases/download/beta/MyVault-Beta-0.2.4-beta.41-aarch64.app.tar.gz",
  );
});

test("the beta feed never takes the real app's file, nor the real feed the beta's", () => {
  assert.throws(() => buildFeed({ ...beta, names }), /No update file for darwin-aarch64/);
  assert.throws(() => buildFeed({ ...base, names: beta.names }), /No update file/);
});
