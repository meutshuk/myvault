// Run with: node --test scripts/channel-icons.test.mjs
// The icons themselves are made by scripts/channel-icons.mjs and committed.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tauri = join(root, "apps/desktop/src-tauri");
const same = (a, b) => readFileSync(a).equals(readFileSync(b));

test("beta and dev have desktop icons of their own", () => {
  const icons = (file) => JSON.parse(readFileSync(join(tauri, file), "utf8")).bundle.icon;
  const real = icons("tauri.conf.json");
  const beta = icons("tauri.beta.conf.json");
  const dev = icons("tauri.dev.conf.json");
  assert.equal(beta.length, real.length);
  assert.equal(dev.length, real.length);
  real.forEach((icon, i) => {
    assert.ok(!same(join(tauri, icon), join(tauri, beta[i])), beta[i]);
    assert.ok(!same(join(tauri, icon), join(tauri, dev[i])), dev[i]);
    assert.ok(!same(join(tauri, beta[i]), join(tauri, dev[i])), dev[i]);
  });
});

test("beta and debug replace the Android icon at every density", () => {
  const src = join(tauri, "gen/android/app/src");
  const densities = readdirSync(join(src, "main/res")).filter((dir) => /^mipmap-\w*dpi$/.test(dir));
  assert.equal(densities.length, 5);
  for (const density of densities) {
    for (const file of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_background.png", "ic_launcher_foreground.png"]) {
      const real = join(src, "main/res", density, file);
      assert.ok(existsSync(real), real);
      for (const channel of ["beta", "debug"]) assert.ok(!same(real, join(src, channel, "res", density, file)), `${channel} ${density} ${file}`);
    }
  }
});

test("beta and dev have toolbar icons of their own", () => {
  const dir = join(root, "apps/extension/public");
  for (const size of [16, 32, 48, 128]) {
    for (const channel of ["beta", "dev"]) {
      assert.ok(!same(join(dir, `icon/${size}.png`), join(dir, `icon-${channel}/${size}.png`)), `${channel} ${size}`);
    }
  }
});
