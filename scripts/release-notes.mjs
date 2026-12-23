#!/usr/bin/env node
// Release plumbing for the tag-triggered workflow (.github/workflows/release.yml).
//
//   node scripts/release-notes.mjs vX.Y.Z [CHANGELOG.md]
//   node scripts/release-notes.mjs beta [CHANGELOG.md]     what a beta build has: [Unreleased]
//
// Checks the tag against VERSION and prints the matching CHANGELOG section (without its
// heading) to stdout. Exits 1 with a reason when the tag is not releasable:
//   - the tag is not `v` + SemVer
//   - the tag differs from VERSION
//   - a final release (no `-rc.1` style suffix) has no `## [x.y.z]` section
// A pre-release with no section of its own falls back to `## [Unreleased]`.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isSemver, readVersionFile } from "./version.mjs";

export function isPrerelease(version) {
  return version.includes("-");
}

/** Body of `## [heading] …` up to the next `## ` heading, trimmed; undefined if absent. */
export function section(changelog, heading) {
  const lines = changelog.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`## [${heading}]`));
  if (start === -1) return undefined;
  let end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join("\n").trim();
}

export function notesFor({ tag, versionFile, changelog }) {
  if (!tag.startsWith("v") || !isSemver(tag.slice(1))) {
    throw new Error(`Tag "${tag}" is not vX.Y.Z`);
  }
  const version = tag.slice(1);
  if (version !== versionFile) {
    throw new Error(`Tag ${tag} does not match VERSION (${versionFile}). Run version.mjs set first.`);
  }
  let body = section(changelog, version);
  if (body === undefined && isPrerelease(version)) body = section(changelog, "Unreleased");
  if (body === undefined) throw new Error(`CHANGELOG.md has no "## [${version}]" section`);
  if (body === "") throw new Error(`The CHANGELOG.md section for ${version} is empty`);
  return body;
}

/** A beta may come right after a release, when nothing is listed yet. */
export function betaNotes(changelog) {
  return section(changelog, "Unreleased") || "No changes listed since the last release.";
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const [tag, changelogPath] = process.argv.slice(2);
  if (!tag) {
    console.error("usage: release-notes.mjs vX.Y.Z [CHANGELOG.md]");
    process.exit(2);
  }
  const changelog = readFileSync(changelogPath ?? join(root, "CHANGELOG.md"), "utf8");
  if (tag === "beta") {
    process.stdout.write(`${betaNotes(changelog)}\n`);
    return;
  }
  process.stdout.write(`${notesFor({ tag, versionFile: readVersionFile(root), changelog })}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
