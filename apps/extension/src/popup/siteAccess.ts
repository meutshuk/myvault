// Firefox treats the host permissions of a Manifest V3 extension as optional: until the
// person allows them, MyVault can neither reach the sync server nor run on pages. Chromium
// grants them at install, so there this never asks.
import { browser } from "wxt/browser";

const ALL_SITES = { origins: ["<all_urls>"] };

export function needsHostPrompt(): boolean {
  return import.meta.env.FIREFOX === true;
}

export async function hasHostAccess(): Promise<boolean> {
  if (!needsHostPrompt()) return true;
  try {
    return await browser.permissions.contains(ALL_SITES);
  } catch {
    return false;
  }
}

/** Must be called from a click. */
export async function requestHostAccess(): Promise<boolean> {
  try {
    return await browser.permissions.request(ALL_SITES);
  } catch {
    return false;
  }
}
