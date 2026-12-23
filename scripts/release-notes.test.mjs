// Run with: node --test scripts/release-notes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { betaNotes, isPrerelease, notesFor, section } from "./release-notes.mjs";

const changelog = `# Changelog

## [Unreleased]

Next things.

## [0.2.0] - 2026-01-02

### Added

- Two.

## [0.1.0] - 2025-12-01

- One.
`;

test("section returns the body up to the next heading", () => {
  assert.equal(section(changelog, "0.2.0"), "### Added\n\n- Two.");
  assert.equal(section(changelog, "0.1.0"), "- One.");
  assert.equal(section(changelog, "9.9.9"), undefined);
});

test("a final tag uses its own section", () => {
  assert.equal(notesFor({ tag: "v0.2.0", versionFile: "0.2.0", changelog }), "### Added\n\n- Two.");
});

test("a tag that is not vX.Y.Z is refused", () => {
  for (const tag of ["0.2.0", "v0.2", "release-1", "v1.2.3+x"]) {
    assert.throws(() => notesFor({ tag, versionFile: "0.2.0", changelog }), /not vX\.Y\.Z/, tag);
  }
});

test("a tag that differs from VERSION is refused", () => {
  assert.throws(() => notesFor({ tag: "v0.3.0", versionFile: "0.2.0", changelog }), /does not match VERSION/);
});

test("a final release without a section is refused", () => {
  assert.throws(() => notesFor({ tag: "v0.3.0", versionFile: "0.3.0", changelog }), /no "## \[0\.3\.0\]"/);
});

test("a pre-release falls back to Unreleased, but an empty one is refused", () => {
  assert.equal(notesFor({ tag: "v0.3.0-rc.1", versionFile: "0.3.0-rc.1", changelog }), "Next things.");
  assert.throws(
    () => notesFor({ tag: "v0.3.0-rc.1", versionFile: "0.3.0-rc.1", changelog: "## [Unreleased]\n\n## [0.1.0]\n- x" }),
    /empty/,
  );
});

test("isPrerelease", () => {
  assert.ok(isPrerelease("1.0.0-rc.1"));
  assert.ok(!isPrerelease("1.0.0"));
});

test("a beta lists Unreleased, and says so when that is empty", () => {
  assert.equal(betaNotes(changelog), "Next things.");
  assert.match(betaNotes("## [Unreleased]\n\n## [0.1.0]\n- x"), /No changes listed/);
});
