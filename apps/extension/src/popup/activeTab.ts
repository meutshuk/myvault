import { browser } from "wxt/browser";

import { createDelivery } from "../background/delivery";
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
