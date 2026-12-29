#!/usr/bin/env node
// Runs a command with the settings of MyVault Dev, from `.env.dev` at the repo root.
//
//   node scripts/with-dev-env.mjs <command> [arguments]
//
// `.env.dev` stays on this computer (git-ignored). The first run copies it from `.env.dev.example`.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

/** The environment for a dev command. The file wins over the shell, so a real setting left there is not used. */
export function devEnv(root, shell = process.env) {
  const file = join(root, ".env.dev");
  if (!existsSync(file)) {
    copyFileSync(join(root, ".env.dev.example"), file);
    console.log("Made .env.dev from .env.dev.example. It stays on this computer.");
  }
  const settings = parseEnv(readFileSync(file, "utf8"));
  if (!settings.MYVAULT_SYNC_URL) throw new Error(".env.dev has no MYVAULT_SYNC_URL");
  // The extension reads the same address under its own name.
  return { ...shell, WXT_MYVAULT_SYNC_URL: settings.MYVAULT_SYNC_URL, ...settings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const [command, ...args] = process.argv.slice(2);
  const child = spawn(command, args, { cwd: root, env: devEnv(root), stdio: "inherit", shell: process.platform === "win32" });
  // Ctrl+C reaches the child by itself; wait for it to stop.
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  child.on("error", (error) => {
    console.error(`Could not run ${command}: ${error.message}`);
    process.exit(1);
  });
  child.on("exit", (code) => process.exit(code ?? 1));
}
