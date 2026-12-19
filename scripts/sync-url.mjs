#!/usr/bin/env node
// Checks the sync server URL a release bakes into the apps (the MYVAULT_SYNC_URL variable).
//
//   node scripts/sync-url.mjs <url>
//
// https:// is always fine. Plain http:// is accepted only for a private-network host
// (localhost, 127.x, 10.x, 192.168.x, 172.16-31.x, *.local), because that traffic never crosses
// the internet; such a build only works on that network, and a warning says so.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

/** A dotted-quad IPv4 address as four numbers, or null for any other host name. */
function ipv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

export function isPrivateHost(host) {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".local")) return true;
  const ip = ipv4(h);
  if (!ip) return false;
  const [a, b] = ip;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** `{ ok, warning?, error? }` for a URL string. */
export function checkSyncUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: `"${value}" is not a URL. Use a full address such as https://vault.example.com.` };
  }
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    return { ok: false, error: "The sync URL must be just a scheme, host and port (no path, query or credentials)." };
  }
  if (url.protocol === "https:") return { ok: true };
  if (url.protocol === "http:" && isPrivateHost(url.hostname)) {
    return {
      ok: true,
      warning: `${url.host} is a private-network address over plain HTTP. These builds only work on that network and are for the owner's own use.`,
    };
  }
  return {
    ok: false,
    error: `${value} must be https://. Plain http:// is allowed only for a private-network host.`,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkSyncUrl(process.argv[2] ?? "");
  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  if (result.warning) console.log(`::warning::${result.warning}`);
  console.log("Sync URL accepted");
}
