#!/usr/bin/env node
// Makes the icons of MyVault Beta (red) and MyVault Dev (red with a DEV badge) from the drawings
// of the real icon, for the desktop, Android and the browser extension.
//
//   node scripts/channel-icons.mjs
//
// Run it after the real icon changes, and commit what it writes. It never touches the real icons.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DESKTOP = join(ROOT, "apps/desktop");
const ICONS = join(DESKTOP, "src-tauri/icons");
const ANDROID = join(DESKTOP, "src-tauri/gen/android/app/src");
const EXTENSION = join(ROOT, "apps/extension");

const DESKTOP_FILES = ["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns", "icon.ico"];
const EXTENSION_SIZES = [16, 32, 48, 128];

/** `android` is the Gradle source folder that holds the channel's icons (app/build.gradle.kts). */
const CHANNELS = [
  { name: "beta", badge: false, android: "beta" },
  { name: "dev", badge: true, android: "debug" },
];

const INK = "#112534";
/** Colours of the real icon, and what they become. */
const RED = [
  ['stop-color="#ffffff"', 'stop-color="#f5473c"'],
  ['stop-color="#d4dae9"', 'stop-color="#b3101c"'],
];
const GLYPH = [
  [`fill="${INK}" stroke="${INK}"`, 'fill="#ffffff" stroke="#ffffff"'],
  ['stroke="#b3e7fd"', 'stroke="#c4161c"'],
];

/** Swaps colours, and fails if the drawing no longer has one of them. */
function recolour(svg, swaps) {
  return swaps.reduce((text, [from, to]) => {
    if (!text.includes(from)) throw new Error(`The icon drawing has no ${from}; update scripts/channel-icons.mjs.`);
    return text.replaceAll(from, to);
  }, svg);
}

const addToEnd = (svg, extra) => svg.replace(/<\/svg>\s*$/, `${extra}\n</svg>\n`);

/** The letters DEV as strokes 140 high and 390 wide, so the icon needs no font. */
const LETTERS = "M0 0 V140 H34 A70 70 0 0 0 34 0 Z M240 0 H160 V140 H240 M160 70 H228 M290 0 L340 140 L390 0";

function pill({ cy, width, height }, attributes) {
  return `<rect x="${512 - width / 2}" y="${cy - height / 2}" width="${width}" height="${height}" rx="${height * 0.3}" ${attributes}/>`;
}

function letters({ cy, letter }, colour) {
  const scale = letter / 140;
  const at = `translate(${512 - 195 * scale} ${cy - 70 * scale}) scale(${scale})`;
  return `<path transform="${at}" d="${LETTERS}" fill="none" stroke="${colour}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>`;
}

const badge = (box) => `${pill(box, `fill="${INK}"`)}${letters(box, "#ffffff")}`;

// Where the badge sits on each drawing. The Android one has to stay inside a round launcher mask,
// and the toolbar one has to be readable at 16 px.
const BADGE = {
  desktop: { cy: 756, width: 640, height: 240, letter: 140 },
  android: { cy: 700, width: 440, height: 168, letter: 100 },
  toolbar: { cy: 790, width: 900, height: 370, letter: 230 },
};

/** Themed icons on Android 13 have one colour, so the badge is a shape with the letters cut out. */
function monochromeWithBadge(svg) {
  const box = BADGE.android;
  const gap = { ...box, width: box.width + 48, height: box.height + 48 };
  const masks = `<mask id="around" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#fff"/>${pill(gap, 'fill="#000"')}</mask>
  <mask id="dev" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#fff"/>${letters(box, "#000")}</mask></defs>
  <g mask="url(#around)">`;
  return addToEnd(svg.replace("</defs>", masks), `</g><g mask="url(#dev)">${pill(box, 'fill="#000"')}</g>`);
}

function tauriIcon(source, out, sizes = []) {
  const custom = sizes.length ? ["-p", sizes.join(",")] : [];
  execFileSync("pnpm", ["tauri", "icon", source, "-o", out, ...custom], { cwd: DESKTOP, stdio: ["ignore", "ignore", "inherit"] });
}

function make({ name, badge: withBadge, android }, tmp) {
  const read = (path) => readFileSync(path, "utf8");
  const save = (file, svg) => {
    writeFileSync(join(tmp, file), svg);
    return join(tmp, file);
  };
  const finish = (svg, box) => (withBadge ? addToEnd(svg, badge(box)) : svg);

  const main = save("icon.svg", finish(recolour(read(join(ICONS, "icon-source.svg")), [...RED, ...GLYPH]), BADGE.desktop));
  tauriIcon(main, join(tmp, "main"));
  mkdirSync(join(ICONS, name), { recursive: true });
  for (const file of DESKTOP_FILES) cpSync(join(tmp, "main", file), join(ICONS, name, file));

  const layers = join(ICONS, "android-source");
  save("background.svg", recolour(read(join(layers, "background.svg")), RED));
  save("foreground.svg", finish(recolour(read(join(layers, "foreground.svg")), GLYPH), BADGE.android));
  const mono = read(join(layers, "monochrome.svg"));
  save("monochrome.svg", withBadge ? monochromeWithBadge(mono) : mono);
  save("manifest.json", JSON.stringify({ ...JSON.parse(read(join(layers, "manifest.json"))), default: "icon.svg" }));
  tauriIcon(join(tmp, "manifest.json"), join(tmp, "layers"));

  // Android 7 shows the whole icon; later versions put the layers together. The one-colour layer
  // is the real icon's unless there is a badge on it.
  const files = [
    ["main", "ic_launcher.png"],
    ["main", "ic_launcher_round.png"],
    ["layers", "ic_launcher_background.png"],
    ["layers", "ic_launcher_foreground.png"],
    ...(withBadge ? [["layers", "ic_launcher_monochrome.png"]] : []),
  ];
  for (const density of readdirSync(join(ANDROID, "main/res")).filter((dir) => /^mipmap-\w*dpi$/.test(dir))) {
    const to = join(ANDROID, android, "res", density);
    mkdirSync(to, { recursive: true });
    for (const [from, file] of files) cpSync(join(tmp, from, "android", density, file), join(to, file));
  }

  const toolbar = save("toolbar.svg", finish(recolour(read(join(EXTENSION, "assets/icon-source.svg")), [...RED, ...GLYPH]), BADGE.toolbar));
  tauriIcon(toolbar, join(tmp, "toolbar"), EXTENSION_SIZES);
  const to = join(EXTENSION, "public", `icon-${name}`);
  mkdirSync(to, { recursive: true });
  for (const size of EXTENSION_SIZES) cpSync(join(tmp, "toolbar", `${size}x${size}.png`), join(to, `${size}.png`));
}

for (const channel of CHANNELS) {
  const tmp = mkdtempSync(join(tmpdir(), `myvault-icons-${channel.name}-`));
  try {
    make(channel, tmp);
    console.log(`made the ${channel.name} icons`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
