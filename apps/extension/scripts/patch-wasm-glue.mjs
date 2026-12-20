// wasm-bindgen's loader falls back to `new URL('myvault_wasm_bg.wasm', import.meta.url)`.
// The bundler sees that and inlines the whole .wasm into the background script as base64
// (a third bigger, and compiled without streaming). The extension always passes the URL
// of the file it ships, so the fallback is removed. Fails if the glue changed shape.
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../src/wasm/pkg/myvault_wasm.js", import.meta.url);
const source = readFileSync(file, "utf8");
const fallback = "new URL('myvault_wasm_bg.wasm', import.meta.url)";
if (!source.includes(fallback)) {
  if (source.includes("/* no default wasm url */")) process.exit(0); // already patched
  console.error("patch-wasm-glue: the wasm-bindgen glue no longer has the expected default URL");
  process.exit(1);
}
writeFileSync(file, source.replace(fallback, "undefined /* no default wasm url */"));
