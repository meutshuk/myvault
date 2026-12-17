import { browser } from "wxt/browser";

import { sync, vault } from "../background/instance";

export default defineBackground(() => {
  // Keep the session key out of reach of content scripts, which run in web pages.
  void browser.storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })?.catch?.(() => {});

  // A restarted worker reopens the vault from the memory-only key if it is still there.
  const ready = vault.restore();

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
