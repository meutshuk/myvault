import { browser } from "wxt/browser";

import { createApi } from "./api";
import { DEVICE_NAME, SYNC_URL } from "./config";
import { getCore } from "./core";
import { createDelivery } from "./delivery";
import { VaultIndex } from "./index";
import { ItemsService } from "./items";
import { Router } from "./router";
import { VaultSession } from "./session";
import { ItemStore } from "./store";
import { SyncEngine } from "./sync";

const api = createApi({ baseUrl: SYNC_URL });

/** The one vault session, store, index and sync engine of the background context. */
export const vault = new VaultSession({ api, core: getCore, deviceName: DEVICE_NAME });
export const store = new ItemStore();
export const index = new VaultIndex();
export const sync = new SyncEngine({ core: getCore, session: vault, api, store, index });
export const items = new ItemsService({ core: getCore, session: vault, store, index, sync });

// When the vault opens: load the list and start syncing. When it locks: stop, and forget the list.
vault.onUnlock(async () => {
  await items.loadIndex();
  await sync.start();
});
vault.onLock(() => {
  index.clear();
  void sync.stop();
});
// Signing out removes the account from this browser, and everything synced for it.
vault.onSignOut(async () => {
  await store.clear();
});

const delivery = createDelivery();

export const router = new Router({
  core: getCore,
  runtimeId: browser.runtime.id,
  extensionBase: browser.runtime.getURL("/"),
  session: vault,
  items,
  index,
  sync,
  openPopup: async () => {
    await browser.action.openPopup?.();
  },
  deliver: delivery.deliver,
  inject: delivery.inject,
});
