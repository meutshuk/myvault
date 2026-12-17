import { browser } from "wxt/browser";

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

/** Fills the open tab with this login, then closes the popup. */
export async function autofillActiveTab(send: (message: { type: "autofill_tab"; itemId: string; tabId: number }) => Promise<unknown>, itemId: string): Promise<boolean> {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) return false;
    await send({ type: "autofill_tab", itemId, tabId: tab.id });
    window.close();
    return true;
  } catch {
    return false;
  }
}
