import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { IDBFactory } from "fake-indexeddb";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { createApi } from "../src/background/api";
import type { Core } from "../src/background/core";
import { VaultIndex } from "../src/background/index";
import { ItemsService } from "../src/background/items";
import { VaultSession } from "../src/background/session";
import { ItemStore } from "../src/background/store";
import { SyncEngine } from "../src/background/sync";
import { FakeServer } from "./fakeServer";

// Vitest runs from apps/extension.
const WASM = resolve(process.cwd(), "src/wasm/pkg/myvault_wasm_bg.wasm");

let core: Promise<Core> | null = null;

/** Loads the real WebAssembly core from disk (run `pnpm wasm` first). */
export function loadTestCore(): Promise<Core> {
  core ??= (async () => {
    const module = await import("../src/wasm/pkg/myvault_wasm.js");
    module.initSync({ module: readFileSync(WASM) });
    return module;
  })();
  return core;
}

export function newSession(server: FakeServer): VaultSession {
  return new VaultSession({
    api: createApi({ baseUrl: "http://sync.test", fetch: server.fetch, timeoutMs: 1000 }),
    core: loadTestCore,
    deviceName: "MyVault for Test",
  });
}

export function resetBrowser(): void {
  fakeBrowser.reset();
  globalThis.indexedDB = new IDBFactory();
}

export type Stack = ReturnType<typeof newStack>;

/** A whole background context (session, store, index, sync, items) over the fake server. */
export function newStack(server: FakeServer, options: { now?: () => number } = {}) {
  const api = createApi({ baseUrl: "http://sync.test", fetch: server.fetch, timeoutMs: 1000 });
  const session = new VaultSession({ api, core: loadTestCore, deviceName: "MyVault for Test" });
  const store = new ItemStore(`myvault-${Math.random()}`);
  const index = new VaultIndex();
  const sync = new SyncEngine({ core: loadTestCore, session, api, store, index, now: options.now });
  const items = new ItemsService({ core: loadTestCore, session, store, index, sync, now: options.now });
  session.onSignOut(() => store.clear());
  session.onLock(() => index.clear());
  return { session, store, index, sync, items, api };
}
