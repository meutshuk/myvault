import { browser } from "wxt/browser";

import type { PushedMessage, SiteHints, SiteHintsRequest } from "../background/messages";
import { AutofillController } from "../content/controller";
import { readSiteHints } from "../content/siteHints";

/** Set once this script has started in a page. The background may inject the script again (when
 *  the browser did not run it by itself), and a second copy must not listen twice. */
const STARTED = "__myvaultContentStarted";

export default defineContentScript({
  matches: ["<all_urls>"],
  allFrames: true,
  runAt: "document_idle",
  main() {
    const scope = globalThis as unknown as Record<string, boolean | undefined>;
    if (scope[STARTED]) return;
    scope[STARTED] = true;

    const controller = new AutofillController({
      doc: document,
      send: (message) => browser.runtime.sendMessage(message).catch(() => undefined),
      menuUrl: browser.runtime.getURL("/inline-menu.html"),
      barUrl: browser.runtime.getURL("/save-bar.html"),
      confirm: (text) => window.confirm(text),
    });
    controller.start();

    // Only the background pushes messages to a content script; a page cannot.
    browser.runtime.onMessage.addListener((message, sender): Promise<SiteHints> | undefined => {
      if (sender.id !== browser.runtime.id || sender.tab) return;
      // The popup asks what the page calls itself, to name a login it is about to add by hand.
      if ((message as SiteHintsRequest).type === "site_hints") return Promise.resolve(readSiteHints(document));
      void controller.receive(message as PushedMessage);
    });
  },
});
