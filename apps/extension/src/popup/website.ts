import { browser } from "wxt/browser";

/** How one of a login's saved addresses is shown, and whether it can be opened. The desktop app
 *  has the same rule in `lib/website.ts`. */
export type Website = {
  text: string;
  /** The address to open, or null when it is not one a browser should open. */
  url: string | null;
  /** Plain http: what is typed there can be read on the way. */
  insecure: boolean;
  /** An Android app that was remembered for this login, not a website. */
  app: boolean;
};

const APP_SCHEME = "androidapp://";

export function describeWebsite(saved: string): Website {
  const address = saved.trim();
  if (address.startsWith(APP_SCHEME)) {
    return { text: address.slice(APP_SCHEME.length), url: null, insecure: false, app: true };
  }
  const insecure = /^http:\/\//i.test(address);
  return { text: address.replace(/^https:\/\//i, ""), url: webAddress(address), insecure, app: false };
}

/** http or https, with no user name or password in it. No scheme means https. */
function webAddress(address: string): string | null {
  try {
    const url = new URL(address.includes("://") ? address : `https://${address}`);
    return /^https?:$/.test(url.protocol) && url.hostname !== "" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Opens one of a login's saved websites in a new tab. The popup closes by itself. */
export async function openWebsite(url: string): Promise<boolean> {
  try {
    await browser.tabs.create({ url });
    return true;
  } catch {
    return false;
  }
}
