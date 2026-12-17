// Decides whether a saved login belongs to a web page. Matching is by registrable domain
// ("console.aws.amazon.com" matches "amazon.com"), never by substring, and a page on plain
// http never gets the credentials of an https item (that would send them in the clear).
import { getDomain } from "tldts";

export type MatchMode = "base_domain" | "host" | "exact";

function parse(url: string): URL | null {
  try {
    const parsed = new URL(url.includes("://") ? url : `https://${url}`);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

function sameSite(a: URL, b: URL, mode: MatchMode): boolean {
  if (mode === "exact") return a.origin === b.origin && a.pathname === b.pathname;
  if (mode === "host") return a.hostname === b.hostname;
  // tldts has no registrable domain for IP addresses and "localhost": compare the host.
  const left = getDomain(a.hostname, { allowPrivateDomains: true });
  const right = getDomain(b.hostname, { allowPrivateDomains: true });
  return left !== null && left === right ? true : left === null && right === null && a.hostname === b.hostname;
}

/** True when a page at `pageUrl` may be offered the login saved for `itemUrl`. */
export function urlMatches(itemUrl: string, pageUrl: string, mode: MatchMode = "base_domain"): boolean {
  const item = parse(itemUrl);
  const page = parse(pageUrl);
  if (!item || !page) return false;
  if (item.protocol === "https:" && page.protocol === "http:") return false;
  return sameSite(item, page, mode);
}

export function anyUrlMatches(itemUrls: string[], pageUrl: string, mode: MatchMode = "base_domain"): boolean {
  return itemUrls.some((url) => urlMatches(url, pageUrl, mode));
}
