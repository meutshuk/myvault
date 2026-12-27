/** How one of a login's saved addresses is shown, and whether it can be opened. */
export type Website = {
  text: string;
  /** Rust checks the same rule again before it opens anything (`website.rs`). */
  canOpen: boolean;
  /** Plain http: what is typed there can be read on the way. */
  insecure: boolean;
  /** An Android app that was remembered for this login, not a website. */
  app: boolean;
};

const APP_SCHEME = "androidapp://";

export function describeWebsite(saved: string): Website {
  const address = saved.trim();
  if (address.startsWith(APP_SCHEME)) {
    return { text: address.slice(APP_SCHEME.length), canOpen: false, insecure: false, app: true };
  }
  const insecure = /^http:\/\//i.test(address) && !isThisDevice(address);
  return { text: address.replace(/^https:\/\//i, ""), canOpen: isWebAddress(address), insecure, app: false };
}

/** `localhost` and the like: nothing travels, so nothing can be read. Same rule as `audit.rs`. */
function isThisDevice(address: string): boolean {
  try {
    const { hostname } = new URL(address);
    return /^(.+\.)?localhost$|^127\.|^\[::1\]$/.test(hostname);
  } catch {
    return false;
  }
}

/** http or https, with no user name or password in it. No scheme means https. */
function isWebAddress(address: string): boolean {
  try {
    const url = new URL(address.includes("://") ? address : `https://${address}`);
    return /^https?:$/.test(url.protocol) && url.hostname !== "" && !url.username && !url.password;
  } catch {
    return false;
  }
}
