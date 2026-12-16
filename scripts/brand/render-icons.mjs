#!/usr/bin/env node
// Renders every raster brand asset from the master SVGs in docs/brand/.
//
//   npm i --no-save --no-package-lock @fontsource/bricolage-grotesque @fontsource/dm-sans
//   xvfb-run -a node scripts/brand/render-icons.mjs     # or plain `node` on a desktop
//
// Needs Playwright with Chromium (`require('playwright')`). Chrome runs headful,
// so a machine without a display needs a virtual one (xvfb-run). It is a dev-time
// tool: run it after changing a master SVG and commit what it writes.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BRAND = join(ROOT, 'docs', 'brand');
const read = (name) => readFileSync(join(BRAND, name), 'utf8');

// --- Fonts, embedded as data URLs so the page needs no network ----------------
const fontFile = (family, weight) =>
  join(ROOT, 'node_modules', '@fontsource', family, 'files', `${family}-latin-${weight}-normal.woff2`);
const FONTS = [
  ['Bricolage Grotesque', 'bricolage-grotesque', 800],
  ['DM Sans', 'dm-sans', 500],
];
for (const [, family, weight] of FONTS) {
  if (!existsSync(fontFile(family, weight))) {
    throw new Error(`missing ${fontFile(family, weight)}: install the fonts first (see the top of this file)`);
  }
}
const FONT_CSS = FONTS.map(
  ([name, family, weight]) =>
    `@font-face{font-family:'${name}';font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(fontFile(family, weight)).toString('base64')}) format('woff2')}`,
).join('');

// --- Sources -----------------------------------------------------------------
const appIcon = read('ludexa-app-icon.svg');
const maskable = read('ludexa-icon-maskable.svg');
const mark = read('ludexa-mark.svg');
const markDark = read('ludexa-mark-dark.svg');
const mono = read('ludexa-mark-mono.svg');
const monoIn = (color) => mono.replace('<svg ', `<svg style="color:${color}" `);
const lockup = read('ludexa-lockup.svg');
const lockupDark = read('ludexa-lockup-dark.svg');
// The lockup for the felt plate: a white L and wordmark, the amber token.
const lockupFelt = lockupDark.replace('#4fe0b5', '#f4fbf8').replace('#eaf3ef', '#f4fbf8');

const TAGLINE = 'Your games. Your rules. Anywhere.';
const plate = ({ svg, bg, ink, lockupWidth, taglineSize, gap }) =>
  `<div style="width:100%;height:100%;background:${bg};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${gap}px">` +
  `<div style="width:${lockupWidth}px">${svg}</div>` +
  `<div style="font:500 ${taglineSize}px 'DM Sans',sans-serif;color:${ink}">${TAGLINE}</div></div>`;
const banner = (svg, bg, ink) => plate({ svg, bg, ink, lockupWidth: 620, taglineSize: 34, gap: 26 });
const social = (svg, bg, ink) => plate({ svg, bg, ink, lockupWidth: 720, taglineSize: 40, gap: 36 });
const square = (svg) => `<div style="width:100%;height:100%">${svg}</div>`;

// --- Outputs: [file under docs/brand, width, height, html, transparent] -------
const outputs = [
  ['ludexa-banner.png', 1600, 440, banner(lockup, '#f3f7f5', '#51655e')],
  ['ludexa-banner-dark.png', 1600, 440, banner(lockupDark, '#0b1512', '#9db3ab')],
  ['ludexa-app-icon-512.png', 512, 512, square(appIcon), true],
  ['png/ludexa-app-icon-1024.png', 1024, 1024, square(appIcon), true],
  ['png/ludexa-icon-maskable-1024.png', 1024, 1024, square(maskable)],
  ['png/ludexa-mark-512.png', 512, 512, square(mark), true],
  ['png/ludexa-mark-1024.png', 1024, 1024, square(mark), true],
  ['png/ludexa-mark-dark-1024.png', 1024, 1024, square(markDark), true],
  ['png/ludexa-mark-black-1024.png', 1024, 1024, square(monoIn('#000000')), true],
  ['png/ludexa-mark-white-1024.png', 1024, 1024, square(monoIn('#ffffff')), true],
  ['png/ludexa-lockup.png', 800, 240, square(lockup), true],
  ['png/ludexa-lockup-dark.png', 800, 240, square(lockupDark), true],
  ['png/ludexa-social-preview.png', 1280, 640, social(lockupFelt, '#0f5b4a', '#ddf5ec')],
  ['png/ludexa-social-preview-dark.png', 1280, 640, social(lockupDark, '#0b1512', '#9db3ab')],
];

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ headless: false });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [out, width, height, html, transparent] of outputs) {
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<style>${FONT_CSS}html,body{margin:0;width:100%;height:100%;background:transparent}svg{display:block;width:100%;height:100%}</style>${html}`,
  );
  await page.evaluate(() => document.fonts.ready);
  const path = join(BRAND, out);
  mkdirSync(dirname(path), { recursive: true });
  await page.screenshot({ path, omitBackground: Boolean(transparent) });
  console.log(`wrote docs/brand/${out}`);
}
await browser.close();
