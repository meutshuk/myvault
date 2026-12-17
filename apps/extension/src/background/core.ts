// The WebAssembly core. Everything that touches a key or decrypts goes through it.
import { browser } from "wxt/browser";

export type Core = typeof import("../wasm/pkg/myvault_wasm.js");

type Loader = () => Promise<Core>;

const defaultLoader: Loader = async () => {
  const core = await import("../wasm/pkg/myvault_wasm.js");
  // A real file in the extension (public/wasm), so the browser can compile it as it streams in.
  await core.default({ module_or_path: browser.runtime.getURL("/wasm/myvault_wasm_bg.wasm") });
  return core;
};

let loader: Loader = defaultLoader;
let loaded: Promise<Core> | null = null;

/** Loads the module once and reuses it. */
export function getCore(): Promise<Core> {
  loaded ??= loader();
  return loaded;
}

/** For tests, which load the .wasm bytes from disk instead of fetching a URL. */
export function setCoreLoader(next: Loader): void {
  loader = next;
  loaded = null;
}
