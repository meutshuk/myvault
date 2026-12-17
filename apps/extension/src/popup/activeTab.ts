import { browser } from "wxt/browser";

import { createDelivery } from "../background/delivery";
import type { SiteHints } from "../background/messages";
import { cleanHints, siteNameFor } from "../background/siteName";
import { IpcError } from "./ipc";

/** The address of the page the popup was opened on, if it is a web page. */
export async function activeTabUrl(): Promise<string | null> {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url;
    return url && /^https?:\/\//.test(url) ? url : null;
  } catch {
    return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export type AutofillFailure = "unreachable" | "locked" | "failed";
export type AutofillOutcome = { ok: true } | { ok: false; reason: AutofillFailure };

/**
 * Fills the open tab with this login and closes the popup. If it could not, the popup stays open
 * and says why: closing it on a failure is what made a broken autofill look like a button that
 * did nothing.
 */
export async function autofillActiveTab(send: (message: { type: "autofill_tab"; itemId: string; tabId: number }) => Promise<unknown>, itemId: string): Promise<AutofillOutcome> {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) return { ok: false, reason: "failed" };
    await send({ type: "autofill_tab", itemId, tabId: tab.id });
    window.close();
    return { ok: true };
  } catch (error) {
    const code = error instanceof IpcError ? error.code : "";
    return { ok: false, reason: code === "no_content_script" ? "unreachable" : code === "locked" ? "locked" : "failed" };
  }
}

/**
 * Runs our content script in the tab the popup was opened on. Firefox starts content scripts only
 * on pages loaded after the person allows websites, so right after they do, the page in front of
 * them would still have none. Running the script twice is harmless: it starts only once.
 */
export async function injectIntoActiveTab(): Promise<boolean> {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined || !tab.url || !/^https?:\/\//.test(tab.url)) return false;
    return await createDelivery().inject(tab.id);
  } catch {
    return false;
  }
}

/**
 * A name for a login about to be added by hand for the open page: what the page calls itself, or
 * failing that its domain. The tab's title is free (the popup was opened on it); the page's own
 * site name needs its content script, which may not be there, and then the title and domain do.
 */
export async function suggestedSiteName(url: string): Promise<string> {
  const hints: SiteHints = {};
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.title) hints.title = tab.title;
    if (tab?.id !== undefined) {
      const reply = (await browser.tabs.sendMessage(tab.id, { type: "site_hints" })) as SiteHints | undefined;
      if (reply?.site_name) hints.site_name = reply.site_name;
    }
  } catch {
    // No content script in this page: the title and the domain are enough.
  }
  return siteNameFor(url, cleanHints(hints));
}
