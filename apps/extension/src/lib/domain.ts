export function extractDomain(rawUrl: string): string {
  try {
    const url = new URL(rawUrl.startsWith("http://") || rawUrl.startsWith("https://") ? rawUrl : `https://${rawUrl}`);
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return rawUrl.toLowerCase().trim();
  }
}

export function matchesDomain(itemUrl: string, targetUrl: string): boolean {
  const d1 = extractDomain(itemUrl);
  const d2 = extractDomain(targetUrl);
  if (!d1 || !d2) return false;
  return d1 === d2 || d1.endsWith(`.${d2}`) || d2.endsWith(`.${d1}`);
}

export function normalizeLoginUrl(rawUrl: string): string {
  try {
    const url = new URL(
      rawUrl.startsWith("http://") || rawUrl.startsWith("https://") ? rawUrl : `https://${rawUrl}`
    );
    return url.origin;
  } catch {
    return rawUrl.trim();
  }
}
