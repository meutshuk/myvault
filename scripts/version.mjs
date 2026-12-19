#!/usr/bin/env node
// One version for the product. `VERSION` at the repo root is the source of truth.
//
//   node scripts/version.mjs check          every file below matches VERSION
//   node scripts/version.mjs set 0.2.0      write VERSION and every file below
//
// Android needs nothing extra: Tauri derives versionName/versionCode from
// tauri.conf.json when it generates the Gradle project. The sync server
// (apps/server) is deployed on its own and keeps its own version.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// SemVer 2.0.0, without build metadata (Tauri and Cargo both accept pre-releases).
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

export const isSemver = (v) => SEMVER.test(v);

/** A Cargo.toml: the first `version = "…"` inside [package]. */
const cargoToml = {
  read(text) {
    const m = text.match(/^\[package\][^[]*?^version\s*=\s*"([^"]+)"/ms);
    return m?.[1];
  },
  write(text, v) {
    return text.replace(/^(\[package\][^[]*?^version\s*=\s*)"[^"]+"/ms, `$1"${v}"`);
  },
};

/** JSON files whose top-level "version" key is the one to keep (first match only). */
const jsonVersion = {
  read: (text) => text.match(/^\s*"version"\s*:\s*"([^"]+)"/m)?.[1],
  write: (text, v) => text.replace(/^(\s*"version"\s*:\s*)"[^"]+"/m, `$1"${v}"`),
};

/** Workspace crates as Cargo.lock records them. */
export const LOCK_PACKAGES = ["myvault", "myvault-core", "myvault-wasm"];

export const FILES = [
  ["apps/desktop/src-tauri/tauri.conf.json", jsonVersion],
  ["apps/desktop/package.json", jsonVersion],
  ["apps/extension/package.json", jsonVersion],
  ["apps/desktop/src-tauri/Cargo.toml", cargoToml],
  ["crates/myvault-core/Cargo.toml", cargoToml],
  ["crates/myvault-wasm/Cargo.toml", cargoToml],
];

function lockRegex(name) {
  return new RegExp(`(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = )"([^"]+)"`);
}

export function readVersionFile(root) {
  return readFileSync(join(root, "VERSION"), "utf8").trim();
}

/** Returns a list of `{ file, found }` for every place that disagrees with `expected`. */
export function findMismatches(root, expected) {
  const bad = [];
  for (const [file, kind] of FILES) {
    const found = kind.read(readFileSync(join(root, file), "utf8"));
    if (found !== expected) bad.push({ file, found: found ?? "(missing)" });
  }
  const lock = readFileSync(join(root, "Cargo.lock"), "utf8");
  for (const name of LOCK_PACKAGES) {
    const found = lock.match(lockRegex(name))?.[2];
    if (found !== expected) bad.push({ file: `Cargo.lock (${name})`, found: found ?? "(missing)" });
  }
  return bad;
}

export function setVersion(root, version) {
  if (!isSemver(version)) throw new Error(`"${version}" is not a SemVer version (x.y.z)`);
  for (const [file, kind] of FILES) {
    const path = join(root, file);
    const next = kind.write(readFileSync(path, "utf8"), version);
    writeFileSync(path, next);
  }
  const lockPath = join(root, "Cargo.lock");
  let lock = readFileSync(lockPath, "utf8");
  for (const name of LOCK_PACKAGES) lock = lock.replace(lockRegex(name), `$1"${version}"`);
  writeFileSync(lockPath, lock);
  writeFileSync(join(root, "VERSION"), `${version}\n`);
}

function main(argv) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const [cmd, arg] = argv;
  if (cmd === "check") {
    const expected = readVersionFile(root);
    if (!isSemver(expected)) throw new Error(`VERSION holds "${expected}", not a SemVer version`);
    const bad = findMismatches(root, expected);
    if (bad.length) {
      for (const b of bad) console.error(`  ${b.file}: ${b.found} (expected ${expected})`);
      console.error("Run `node scripts/version.mjs set <version>` to sync them.");
      process.exit(1);
    }
    console.log(`All versions match ${expected}`);
  } else if (cmd === "set" && arg) {
    setVersion(root, arg);
    console.log(`Version set to ${arg}. Review the diff, then update CHANGELOG.md.`);
  } else {
    console.error("usage: version.mjs check | set <x.y.z>");
    process.exit(2);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
