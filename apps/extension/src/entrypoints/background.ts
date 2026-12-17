import { browser } from "wxt/browser";

import { router, sync, vault } from "../background/instance";

export default defineBackground(() => {
  // Keep the session key out of reach of content scripts, which run in web pages.
  void browser.storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })?.catch?.(() => {});

  // A restarted worker reopens the vault from the memory-only key if it is still there.
  const ready = vault.restore();

  // One door in. A returned promise is the reply (webextension-polyfill semantics in WXT).
  browser.runtime.onMessage.addListener((message, sender) =>
    ready.then(() => router.handle(message, sender)),
  );
  browser.tabs.onRemoved.addListener((tabId) => void router.prompts.clear(tabId));

  // Fill from the keyboard or the right-click menu: the login for this page, if there is one.
  async function fillActiveTab(tab?: { id?: number; url?: string }) {
    await ready;
    if (!tab?.id || !tab.url) return;
    const result = await router.autofillBest(tab.id, tab.url);
    // Open the popup when it needs the person: pick a login, unlock, or see why this page can't be reached.
    if (result === "choose" || result === "locked" || result === "unreachable") await browser.action.openPopup?.().catch(() => {});
  }
  browser.commands?.onCommand.addListener(async (command) => {
    if (command !== "fill-login") return;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    await fillActiveTab(tab);
  });
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: "fill-login", title: "Fill with MyVault", contexts: ["page", "editable"] });
  });
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "fill-login") void fillActiveTab(tab);
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    void ready.then(() => {
      void vault.handleAlarm(alarm.name);
      sync.handleAlarm(alarm.name);
    });
  });
  browser.idle?.onStateChanged.addListener((state) => {
    void ready.then(() => vault.handleIdleState(state));
  });
});
