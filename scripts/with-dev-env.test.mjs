// Run with: node --test scripts/with-dev-env.test.mjs
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { devEnv } from "./with-dev-env.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function folder() {
  const root = mkdtempSync(join(tmpdir(), "myvault-dev-env-"));
  copyFileSync(join(repo, ".env.dev.example"), join(root, ".env.dev.example"));
  return root;
}

test("the first run makes .env.dev, and it needs nothing outside this computer", () => {
  const root = folder();
  const env = devEnv(root, {});
  assert.equal(readFileSync(join(root, ".env.dev"), "utf8"), readFileSync(join(repo, ".env.dev.example"), "utf8"));
  assert.equal(env.MYVAULT_SYNC_URL, "http://127.0.0.1:8000");
  assert.equal(env.WXT_MYVAULT_SYNC_URL, env.MYVAULT_SYNC_URL);
  assert.match(env.DATABASE_URL, /^sqlite/);
  assert.equal(env.DEV_CONSOLE_MAILER, "true");
  assert.equal(env.SMTP_HOST, "");
});

test("your own .env.dev is kept, and wins over the shell", () => {
  const root = folder();
  writeFileSync(join(root, ".env.dev"), "MYVAULT_SYNC_URL=http://127.0.0.1:9000\nDATABASE_URL=sqlite+aiosqlite:///./mine.db\n");
  const env = devEnv(root, { PATH: "/bin", DATABASE_URL: "postgresql://real", WXT_MYVAULT_SYNC_URL: "https://real.example.com" });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.DATABASE_URL, "sqlite+aiosqlite:///./mine.db");
  assert.equal(env.MYVAULT_SYNC_URL, "http://127.0.0.1:9000");
  assert.equal(env.WXT_MYVAULT_SYNC_URL, "http://127.0.0.1:9000");
});

test("a .env.dev without a server address is refused", () => {
  const root = folder();
  writeFileSync(join(root, ".env.dev"), "JWT_SECRET=x\n");
  assert.throws(() => devEnv(root, {}), /MYVAULT_SYNC_URL/);
});
