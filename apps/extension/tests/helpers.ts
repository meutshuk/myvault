import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { fakeBrowser } from "wxt/testing/fake-browser";

import { createApi } from "../src/background/api";
import type { Core } from "../src/background/core";
import { VaultSession } from "../src/background/session";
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
}
