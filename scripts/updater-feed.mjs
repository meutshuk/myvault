#!/usr/bin/env node
// Builds latest.json, the feed the desktop app's updater reads, from the files a release
// already holds. tauri-action can write it too, but the four desktop jobs run in parallel and
// overwrite each other's entries, so the publish job builds it once, after all of them.
//
//   node scripts/updater-feed.mjs <tag> <owner/repo> <assets-dir> [notes-file] > latest.json
//   node scripts/updater-feed.mjs beta <owner/repo> <assets-dir> <notes-file> <version>
//
// The second form is MyVault Beta's feed. Its release always has the tag `beta`, so the version
// is given separately, and it is built for Apple silicon Macs only.
//
// Each platform needs its update file and the `.sig` beside it (made with the updater key);
// a missing one is an error, so an incomplete release can never be published as "latest".
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Platform key (as the updater names them) -> the update file of that platform. */
export const PLATFORMS = {
  "darwin-aarch64": /^MyVault_aarch64\.app\.tar\.gz$/,
  "darwin-x86_64": /^MyVault_x64\.app\.tar\.gz$/,
  "linux-x86_64": /^MyVault_.+_amd64\.AppImage$/,
  "windows-x86_64": /^MyVault_.+_x64-setup\.exe$/,
};

export const BETA_PLATFORMS = {
  "darwin-aarch64": /^MyVault-Beta-.+-aarch64\.app\.tar\.gz$/,
};

/**
 * @param {{ tag: string, repo: string, names: string[], readSig: (name: string) => string,
 *           notes?: string, pubDate?: string, version?: string,
 *           wanted?: Record<string, RegExp> }} input
 */
export function buildFeed({
  tag,
  repo,
  names,
  readSig,
  notes = "",
  pubDate = new Date().toISOString(),
  version = tag.replace(/^v/, ""),
  wanted = PLATFORMS,
}) {
  const platforms = {};
  for (const [platform, pattern] of Object.entries(wanted)) {
    const matches = names.filter((n) => pattern.test(n));
    if (matches.length !== 1) {
      throw new Error(
        matches.length === 0
          ? `No update file for ${platform} (expected ${pattern}) in the release`
          : `${matches.length} update files for ${platform}: ${matches.join(", ")}`,
      );
    }
    const [file] = matches;
    if (!names.includes(`${file}.sig`)) throw new Error(`${file} has no ${file}.sig`);
    const signature = readSig(`${file}.sig`).trim();
    if (!signature) throw new Error(`${file}.sig is empty`);
    platforms[platform] = {
      signature,
      url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(file)}`,
    };
  }
  return { version, notes: notes.trim(), pub_date: pubDate, platforms };
}

function main(argv) {
  const [tag, repo, dir, notesFile, version] = argv;
  const beta = tag === "beta";
  if (!tag || !repo || !dir || (beta && !version)) {
    console.error("usage: updater-feed.mjs <tag> <owner/repo> <assets-dir> [notes-file]");
    console.error("       updater-feed.mjs beta <owner/repo> <assets-dir> <notes-file> <version>");
    process.exit(2);
  }
  const feed = buildFeed({
    tag,
    repo,
    names: readdirSync(dir),
    readSig: (name) => readFileSync(join(dir, name), "utf8"),
    notes: notesFile ? readFileSync(notesFile, "utf8") : "",
    ...(beta && { version, wanted: BETA_PLATFORMS }),
  });
  process.stdout.write(`${JSON.stringify(feed, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
