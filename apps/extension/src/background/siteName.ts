// A name a person recognises for a site, for the login saved from it: "GitHub", not
// "https://github.com/login" or "accounts.example.co.uk".
//
// The page may say what it calls itself (`og:site_name`, the title). That text is written by the
// site, so it is only ever used as short plain text, never trusted for anything else. When the
// page gives nothing usable the name is the site's own domain, which is always right if plain.
import { getDomain } from "tldts";

import type { SiteHints } from "./messages";

const MAX_HINT = 120;
const MAX_NAME = 40;

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** `shop.example.co.uk` -> `example.co.uk`. An address, `localhost` or an unknown host stays as it is. */
export function registrableDomain(hostname: string): string {
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname;
}

/** Keeps only what is short, plain text from something a page sent. */
export function cleanHints(value: unknown): SiteHints {
  const out: SiteHints = {};
  if (!value || typeof value !== "object") return out;
  for (const key of ["site_name", "title"] as const) {
    const raw = (value as Record<string, unknown>)[key];
    const text = typeof raw === "string" ? tidy(raw) : "";
    if (text) out[key] = text.slice(0, MAX_HINT);
  }
  return out;
}

/** Words that are what a page is, not what it is called. */
const GENERIC = /^(home|home ?page|log ?in|sign ?in|sign ?up|register|welcome|untitled|index|account|accounts|my account|dashboard)$/i;

/** A name the site gave itself, if it is short and says something. */
function declared(name: string | undefined): string | null {
  if (!name) return null;
  const text = tidy(name);
  if (!text || text.length > MAX_NAME || text.includes("://") || GENERIC.test(text)) return null;
  return text;
}

/**
 * The word in the page title that is the site's own name as the site spells it ("GitHub" in
 * "Sign in to GitHub"). It has to match the domain's main word and be written with capitals in
 * it, so a title that merely repeats the host is not taken for a brand.
 */
function fromTitle(title: string | undefined, label: string): string | null {
  if (!title) return null;
  const want = label.replace(/-/g, "").toLowerCase();
  for (const word of title.split(/[\s|·•–—:,;()[\]]+/)) {
    if (word.length < 2 || word.length > MAX_NAME) continue;
    if (word.replace(/-/g, "").toLowerCase() === want && /[a-z]/.test(word) && /[A-Z]/.test(word)) return word;
  }
  return null;
}

/** The name for a login saved from `origin` (any page address works), given what the page said. */
export function siteNameFor(origin: string, hints: SiteHints = {}): string {
  let host: string;
  try {
    host = new URL(origin.includes("://") ? origin : `https://${origin}`).hostname;
  } catch {
    host = origin;
  }
  host = host.replace(/^www\./, "");
  const domain = registrableDomain(host);
  const label = domain.split(".")[0] ?? domain;
  return declared(hints.site_name) ?? fromTitle(hints.title, label) ?? domain;
}
