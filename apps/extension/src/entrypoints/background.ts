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
  browser.tabs.onRemoved.addListener((tabId) => router.captures.delete(tabId));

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
