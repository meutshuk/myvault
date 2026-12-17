// Makes the other half of the cross-compat check: an item and a wrapped key written by
// the WebAssembly build, stored in tests/fixtures/wasm_vault.json. The native test in
// crates/myvault-core/tests/wasm_fixture.rs must be able to open it.
//
//   wasm-pack build crates/myvault-wasm --target nodejs --release --out-dir pkg-node
//   node crates/myvault-wasm/scripts/reverse-fixture.mjs pkg-node
//
// It also prints how long Argon2id takes at the real parameters (64 MiB, t=3, p=4).
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pkg = require(resolve(process.argv[2] ?? "pkg-node"));
const here = dirname(fileURLToPath(import.meta.url));

const password = "wasm side password";
const kdf = { version: 1, algorithm: "argon2id", m_cost: 512, t_cost: 1, p_cost: 1, salt: Array(16).fill(5) };

// The WASM side derives keys and writes an item.
const pending = pkg.PendingUnlock.derive(password, JSON.stringify(kdf));
const authKey = pending.auth_key();
const real = { ...kdf, m_cost: 65536, t_cost: 3, p_cost: 4 };
const t0 = performance.now();
pkg.PendingUnlock.derive(password, JSON.stringify(real)).free();
const argonMs = Math.round(performance.now() - t0);
console.log(`ARGON2 m=64MiB t=3 p=4: ${argonMs} ms`);

// A vault key must exist to wrap; make one by opening a throwaway session from random bytes.
const vaultKey = crypto.getRandomValues(new Uint8Array(32));
const session = pkg.Session.from_key(vaultKey);
const id = "55555555-5555-4555-8555-555555555555";
const made = JSON.parse(
  session.encrypt_new(id, JSON.stringify({ type: "login", name: "From WASM", username: "u", password: "wasm-written-password", urls: ["https://example.com"], notes: "", totp: "JBSWY3DPEHPK3PXP" })),
);
const out = {
  password,
  kdf_params: kdf,
  auth_key: authKey,
  vault_key_hex: Buffer.from(vaultKey).toString("hex"),
  item: { id, item_type: made.item_type, ciphertext: made.ciphertext, nonce: made.nonce },
  expected: { name: "From WASM", password: "wasm-written-password" },
};
writeFileSync(resolve(here, "../tests/fixtures/wasm_vault.json"), JSON.stringify(out, null, 2) + "\n");
console.log("wrote tests/fixtures/wasm_vault.json");
