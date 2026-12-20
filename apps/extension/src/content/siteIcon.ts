// The site's own small picture, read from the page the person is already on.
//
// Only an icon served from the page's own origin is fetched, without cookies, so no one else is
// told about the visit and nothing new is contacted. It is drawn at 32x32 and kept as a small PNG
// that goes into the saved login (encrypted with the rest of it). It is only for show: nothing
// is ever matched or filled by it.
import { isValidIcon } from "../background/siteIcon";

/** The size it is kept at. A 32x32 PNG is a few KiB; the vault allows 12. */
export const ICON_SIZE = 32;
/** An icon file bigger than this is not worth reading for a thumbnail. */
const MAX_FILE_BYTES = 256 * 1024;
/** How many candidates to try before giving up. */
const MAX_TRIES = 4;

export type IconEnv = {
  /** The bytes at a same-origin address, or null (no such file, an error, too big). */
  fetchImage: (url: string) => Promise<Blob | null>;
  /** The image drawn at `size` x `size` as a PNG data URL, or null if it cannot be decoded. */
  render: (image: Blob, size: number) => Promise<string | null>;
};

/** `"16x16 32x32"` -> 32; `"any"` (a scalable icon) -> 0 so it ranks after real sizes. */
function largestSize(sizes: string | null): number {
  let best = 0;
  for (const part of (sizes ?? "").toLowerCase().split(/\s+/)) {
    const match = /^(\d+)x(\d+)$/.exec(part);
    if (match) best = Math.max(best, Math.min(Number(match[1]), Number(match[2])));
  }
  return best;
}

/**
 * Lower is better: just big enough to draw at 32px sharply, then bigger (shrinking stays sharp),
 * then one with no size given, then smaller (blown up, it blurs), and scalable ones last, since
 * not every browser can draw those from a file.
 */
function rank(size: number, scalable: boolean): number {
  if (scalable) return 3000;
  if (size === 0) return 1000;
  return size >= ICON_SIZE ? size - ICON_SIZE : 2000 + (ICON_SIZE - size);
}

/** Same-origin icon addresses for a page, best first. A page's own `<link>`s, then `/favicon.ico`. */
export function iconCandidates(doc: Document): string[] {
  const base = doc.baseURI || doc.URL;
  let origin: string;
  try {
    origin = new URL(base).origin;
  } catch {
    return [];
  }
  if (origin === "null") return [];
  const found: { url: string; score: number }[] = [];
  for (const link of Array.from(doc.querySelectorAll<HTMLLinkElement>("link[rel][href]"))) {
    const rel = (link.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.some((token) => token === "icon" || token === "apple-touch-icon" || token === "apple-touch-icon-precomposed")) continue;
    let url: URL;
    try {
      url = new URL(link.getAttribute("href") ?? "", base);
    } catch {
      continue;
    }
    if (url.origin !== origin || (url.protocol !== "https:" && url.protocol !== "http:")) continue;
    const scalable = (link.getAttribute("type") ?? "").includes("svg") || url.pathname.toLowerCase().endsWith(".svg") || (link.getAttribute("sizes") ?? "").toLowerCase() === "any";
    found.push({ url: url.href, score: rank(largestSize(link.getAttribute("sizes")), scalable) });
  }
  found.sort((a, b) => a.score - b.score);
  const urls = found.map((entry) => entry.url);
  const fallback = new URL("/favicon.ico", origin).href;
  if (!urls.includes(fallback)) urls.push(fallback);
  return Array.from(new Set(urls));
}

/** The page's icon as a small PNG data URL, or null. Never throws: an icon is a nicety. */
export async function readSiteIcon(doc: Document, env: IconEnv = browserIconEnv(doc)): Promise<string | null> {
  for (const url of iconCandidates(doc).slice(0, MAX_TRIES)) {
    try {
      const file = await env.fetchImage(url);
      if (!file || file.size === 0 || file.size > MAX_FILE_BYTES) continue;
      const icon = await env.render(file, ICON_SIZE);
      if (icon && isValidIcon(icon)) return icon;
    } catch {
      // Try the next one.
    }
  }
  return null;
}

/** The real thing: `fetch` and a canvas, in the page's own context. */
export function browserIconEnv(doc: Document): IconEnv {
  const win = doc.defaultView;
  return {
    async fetchImage(url) {
      if (!win) return null;
      const response = await win.fetch(url, { credentials: "omit", cache: "force-cache", redirect: "error" });
      if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) return null;
      return response.blob();
    },
    async render(image, size) {
      if (!win || typeof win.createImageBitmap !== "function") return null;
      const bitmap = await win.createImageBitmap(image);
      try {
        const canvas = doc.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext("2d");
        if (!context || bitmap.width === 0 || bitmap.height === 0) return null;
        // Fit inside the square without stretching, centred.
        const scale = Math.min(size / bitmap.width, size / bitmap.height);
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        context.drawImage(bitmap, Math.round((size - width) / 2), Math.round((size - height) / 2), width, height);
        return canvas.toDataURL("image/png");
      } finally {
        bitmap.close();
      }
    },
  };
}
