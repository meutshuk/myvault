// What the page calls itself, read from the page. Short text only; the background chooses the
// name, because it knows the domain and the page may say anything.
import type { SiteHints } from "../background/messages";

const MAX = 120;

/** In order of how well they name a site rather than a page. */
const NAME_META = ['meta[property="og:site_name"]', 'meta[name="application-name"]', 'meta[name="apple-mobile-web-app-title"]'];

export function readSiteHints(doc: Document): SiteHints {
  const hints: SiteHints = {};
  for (const selector of NAME_META) {
    const content = doc.querySelector<HTMLMetaElement>(selector)?.content.trim();
    if (content) {
      hints.site_name = content.slice(0, MAX);
      break;
    }
  }
  const title = doc.title.trim();
  if (title) hints.title = title.slice(0, MAX);
  return hints;
}
