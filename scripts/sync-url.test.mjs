// Run with: node --test scripts/sync-url.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSyncUrl, isPrivateHost } from "./sync-url.mjs";

test("https is accepted without a warning", () => {
  assert.deepEqual(checkSyncUrl("https://vault.example.com"), { ok: true });
  assert.deepEqual(checkSyncUrl("https://vault.example.com:8443"), { ok: true });
  assert.deepEqual(checkSyncUrl("https://192.168.1.5"), { ok: true });
});

test("http is accepted, with a warning, only for private-network hosts", () => {
  for (const url of [
    "http://192.168.4.67:8001",
    "http://10.0.0.2",
    "http://172.16.0.1:8000",
    "http://172.31.255.255",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://nas.local:8000",
  ]) {
    const r = checkSyncUrl(url);
    assert.ok(r.ok, url);
    assert.match(r.warning, /private-network/, url);
  }
});

test("http to a public host is refused", () => {
  for (const url of ["http://vault.example.com", "http://8.8.8.8", "http://172.32.0.1", "http://172.15.0.1", "http://192.169.1.1"]) {
    assert.equal(checkSyncUrl(url).ok, false, url);
  }
});

test("a host that only looks private is refused", () => {
  assert.equal(checkSyncUrl("http://192.168.1.1.evil.com").ok, false);
  assert.equal(checkSyncUrl("http://localhost.evil.com").ok, false);
  assert.equal(checkSyncUrl("http://10.evil.com").ok, false);
  assert.ok(!isPrivateHost("notlocal"));
});

test("a bare host, other schemes, paths and credentials are refused", () => {
  for (const url of ["192.168.4.67:8001", "vault.example.com", "", "ftp://x.example.com", "https://x.example.com/api", "https://u:p@x.example.com", "https://x.example.com/?a=1"]) {
    assert.equal(checkSyncUrl(url).ok, false, url);
  }
});
