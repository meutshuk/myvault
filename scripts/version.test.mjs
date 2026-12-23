// Run with: node --test scripts/
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { betaVersion, FILES, findMismatches, isSemver, readVersionFile, setVersion } from "./version.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** A scratch copy of just the files the script touches, so tests never edit the repo. */
function scratch() {
  const root = mkdtempSync(join(tmpdir(), "myvault-version-"));
  for (const file of [...FILES.map(([f]) => f), "Cargo.lock", "VERSION"]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(repo, file), join(root, file));
  }
  return root;
}

test("the real repo is in sync", () => {
  const expected = readVersionFile(repo);
  assert.ok(isSemver(expected));
  assert.deepEqual(findMismatches(repo, expected), []);
});

test("isSemver accepts releases and pre-releases, rejects the rest", () => {
  for (const ok of ["0.1.0", "1.20.3", "1.0.0-rc.1", "2.0.0-beta"]) assert.ok(isSemver(ok), ok);
  for (const bad of ["1", "1.2", "v1.2.3", "01.2.3", "1.2.3+build", "1.2.3-", ""]) {
    assert.ok(!isSemver(bad), bad);
  }
});

test("set rewrites every file and VERSION", () => {
  const root = scratch();
  setVersion(root, "9.8.7-rc.1");
  assert.equal(readVersionFile(root), "9.8.7-rc.1");
  assert.deepEqual(findMismatches(root, "9.8.7-rc.1"), []);
  assert.equal(JSON.parse(readFileSync(join(root, "apps/desktop/package.json"), "utf8")).version, "9.8.7-rc.1");
  assert.equal(
    JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")).version,
    "9.8.7-rc.1",
  );
});

test("set changes only version lines", () => {
  const root = scratch();
  const before = readFileSync(join(root, "Cargo.lock"), "utf8");
  setVersion(root, "9.8.7");
  const after = readFileSync(join(root, "Cargo.lock"), "utf8");
  const changed = before.split("\n").filter((l, i) => l !== after.split("\n")[i]);
  assert.equal(changed.length, 3);
  assert.ok(changed.every((l) => l.startsWith("version = ")));
});

test("set refuses a bad version and leaves files alone", () => {
  const root = scratch();
  const before = readFileSync(join(root, "VERSION"), "utf8");
  assert.throws(() => setVersion(root, "v1.0"));
  assert.equal(readFileSync(join(root, "VERSION"), "utf8"), before);
});

test("findMismatches names the file that drifted", () => {
  const root = scratch();
  const p = join(root, "apps/extension/package.json");
  writeFileSync(p, readFileSync(p, "utf8").replace(/"version": "[^"]+"/, '"version": "0.0.9"'));
  const bad = findMismatches(root, readVersionFile(root));
  assert.deepEqual(bad.map((b) => b.file), ["apps/extension/package.json"]);
});

test("a beta sits between the last release and the next one", () => {
  assert.equal(betaVersion("0.2.3", "41"), "0.2.4-beta.41");
  assert.equal(betaVersion("1.9.9", "1"), "1.9.10-beta.1");
  assert.equal(betaVersion("0.3.0-rc.1", "7"), "0.3.0-beta.7");
});

test("a beta needs a plain build number", () => {
  for (const bad of ["0", "01", "-1", "1.2", "x", ""]) assert.throws(() => betaVersion("0.2.3", bad), bad);
});

test("a beta version fits every file", () => {
  const root = scratch();
  const version = betaVersion(readVersionFile(root), "12");
  setVersion(root, version);
  assert.deepEqual(findMismatches(root, version), []);
});
