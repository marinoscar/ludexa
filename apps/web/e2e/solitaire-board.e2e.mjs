#!/usr/bin/env node
// The Solitaire board (#22), end to end, in a real headful Chromium (never headless:
// AGENTS.md), against the Vite dev server (which also serves the board harness,
// e2e/solitaire/harness.html; the harness is never built into the app):
//
//   npm run e2e:solitaire-board --workspace=web          # = xvfb-run -a node e2e/solitaire-board.e2e.mjs
//   UPDATE_BASELINES=1 npm run e2e:solitaire-board --workspace=web   # rewrite e2e/baselines/solitaire/*.png
//   BASE_URL=http://localhost:5173 SHOTS_DIR=/tmp/shots node e2e/solitaire-board.e2e.mjs   # against a running dev server
//
// Needs Playwright with Chromium on the require path (`NODE_PATH=<dir>/node_modules`
// when it is installed globally); it is not a dependency of the app.
//
// What it proves, with every request to /api aborted AND counted (the count must be 0):
//  1. At 360, 390, 768, 1024 and 1440 px in both orientations, a foldable's inner and
//     cover screens and a desktop, in the light and the dark shell: the library offers
//     Solitaire, the play route draws all 13 piles; no page scrolling; every card whole
//     (inside the screen) and unstretched (height = round(width x 1.4)); bar buttons at
//     least 48 px; at 360 px the rank is at least 16 px and the suit 14 px inside the top 24 px.
//  2. Rotating, folding and resizing keep the game: the same cards in the same piles,
//     and a reload resumes the same deal.
//  3. The longest column (a 13-card run under six face-down cards, the harness) fits
//     360 x 640 under the shell's header with strips of at least 24 and 4 px.
//  4. Visual baselines (compact 360 x 640, tablet 768 x 1024, desktop 1440 x 900, light
//     and dark shell) match e2e/baselines/solitaire/ (a fixed deal: crypto's random
//     seed is pinned in the page); a diff over 0.5 % of the pixels fails.
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/solitaire/).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, signInDevice } from './signed-in.mjs';

import { capture } from './capture.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5311);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'solitaire'));
const BASELINES = join(WEB, 'e2e', 'baselines', 'solitaire');
const UPDATE = process.env.UPDATE_BASELINES === '1';
/** The pinned deal for screenshots (crypto.getRandomValues on a one-element Uint32Array). */
const SEED = 20261217;
mkdirSync(SHOTS, { recursive: true });

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
  process.exit(2);
}

const VIEWPORTS = [
  { name: '360x640', width: 360, height: 640 },
  { name: '640x360', width: 640, height: 360 },
  { name: '390x844', width: 390, height: 844 },
  { name: '844x390', width: 844, height: 390 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1024x1366', width: 1024, height: 1366 },
  { name: '1366x1024', width: 1366, height: 1024 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '900x1440', width: 900, height: 1440 },
  { name: 'fold-inner-673x841', width: 673, height: 841 },
  { name: 'fold-cover-280x653', width: 280, height: 653 },
];
const BASELINE_VIEWPORTS = ['360x640', '768x1024', '1440x900'];
const MODES = ['light', 'dark'];

const failures = [];
const results = { viewports: {}, rotation: null, longest: null, baselines: {} };
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

async function startServer() {
  if (process.env.BASE_URL) return { base: process.env.BASE_URL, stop: () => undefined };
  const child = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const base = `http://localhost:${PORT}`;
  for (let i = 0; i < 150; i += 1) {
    try {
      if ((await fetch(base)).ok) return { base, stop: () => process.kill(-child.pid, 'SIGTERM') };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  process.kill(-child.pid, 'SIGTERM');
  throw new Error(`the Vite dev server did not start on ${base}`);
}

/** A context with a pinned deal, the shell mode, and every /api request refused and counted. */
async function newContext(browser, viewport, mode, base) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  if (base) await signInDevice(context, base);
  await context.addInitScript(
    ([seed, themeMode]) => {
      localStorage.setItem('ludexa.theme-mode', themeMode);
      const real = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = (array) => {
        if (array instanceof Uint32Array && array.length === 1) {
          array[0] = seed;
          return array;
        }
        return real(array);
      };
    },
    [SEED, mode],
  );
  const apiRequests = [];
  context.on('request', (request) => {
    // The shell's own background sync (backup, server game packs) is aborted too, and not counted.
    if (new URL(request.url()).pathname.startsWith('/api') && !isBackupSync(request.url())) apiRequests.push(`${request.method()} ${request.url()}`);
  });
  await context.route('**/api/**', (route) => route.abort());
  return { context, apiRequests };
}

async function openTable(page, base) {
  await page.goto(`${base}/play/solitaire`);
  await page.waitForSelector('[data-board] [data-pile="T6"] [data-card]', { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

/** Every card, pile by pile, in order. */
const tableCards = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-pile]')]
      .map((p) => `${p.dataset.pile}:${[...p.querySelectorAll('[data-card]')].map((c) => c.dataset.card).join(',')}`)
      .join(' '),
  );

/** The board's geometry checks, in the page. */
async function measure(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cards = [...document.querySelectorAll('[data-card]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { card: el.dataset.card, x: r.x, y: r.y, w: r.width, h: r.height };
    });
    const outside = cards.filter((c) => c.x < -0.5 || c.y < -0.5 || c.x + c.w > vw + 0.5 || c.y + c.h > vh + 0.5).map((c) => c.card);
    const stretched = cards.filter((c) => Math.abs(c.h - Math.round(c.w * 1.4)) > 0.5).map((c) => `${c.card} ${c.w}x${c.h}`);
    const small = [...document.querySelectorAll('[data-solitaire] button')]
      .filter((b) => b.getBoundingClientRect().width > 0)
      .filter((b) => b.getBoundingClientRect().width < 47.5 || b.getBoundingClientRect().height < 47.5)
      .map((b) => `${b.textContent} ${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`);
    // The index of the first face-up card: its rank, suit and how far down they reach.
    const face = document.querySelector('[data-card]:not([data-card="back"])');
    const index = face?.querySelector('[data-part="index"]');
    const rank = index?.querySelector('span');
    const suit = index?.querySelector('svg');
    const top = face?.getBoundingClientRect().top ?? 0;
    return {
      piles: document.querySelectorAll('[data-pile]').length,
      cards: cards.length,
      cardWidth: cards[0]?.w ?? 0,
      arrangement: document.querySelector('[data-board]')?.dataset.arrangement,
      chrome: document.querySelector('[data-solitaire]')?.dataset.chrome,
      scroll: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, vw, vh },
      outside,
      stretched,
      small,
      rankPx: rank ? parseFloat(getComputedStyle(rank).fontSize) : 0,
      suitPx: suit ? suit.getBoundingClientRect().width : 0,
      indexBottom: index ? Math.max(rank.getBoundingClientRect().bottom, suit.getBoundingClientRect().bottom) - top : 0,
    };
  });
}

/** Share of pixels that differ (any channel by more than 24, after a 3 x 3 blur and a 1 px anti-aliasing tolerance) between two PNGs, compared in the page. */
async function diffRatio(page, a, b) {
  return page.evaluate(
    async ([da, db]) => {
      const load = (src) =>
        new Promise((ok, fail) => {
          const img = new Image();
          img.onload = () => ok(img);
          img.onerror = fail;
          img.src = src;
        });
      const [ia, ib] = await Promise.all([load(da), load(db)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return 1;
      const pixels = (img) => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
      };
      const w = ia.width;
      const h = ia.height;
      // A 3 x 3 box blur first: text is hinted differently by another machine's font stack
      // (CI's Chromium draws the same glyphs at the same place with different stem pixels),
      // which no 1 px window absorbs. Blurring keeps every card, colour and position.
      const blur = (p) => {
        const out = new Float32Array(p.length);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            let r = 0;
            let g = 0;
            let bl = 0;
            let n = 0;
            for (let dy = -1; dy <= 1; dy += 1) {
              for (let dx = -1; dx <= 1; dx += 1) {
                const nx = x + dx;
                const ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                const j = (ny * w + nx) * 4;
                r += p[j];
                g += p[j + 1];
                bl += p[j + 2];
                n += 1;
              }
            }
            const i = (y * w + x) * 4;
            out[i] = r / n;
            out[i + 1] = g / n;
            out[i + 2] = bl / n;
          }
        }
        return out;
      };
      const pa = blur(pixels(ia));
      const pb = blur(pixels(ib));
      // Anti-aliasing tolerant: a pixel differs only when no pixel within 1 px of it in the
      // other image matches it, both ways. Glyph and curve edges rasterise a sub-pixel apart
      // on another machine's Chromium; a moved, missing or recoloured card still fails.
      const same = (p, i, q, j) => Math.abs(p[i] - q[j]) <= 24 && Math.abs(p[i + 1] - q[j + 1]) <= 24 && Math.abs(p[i + 2] - q[j + 2]) <= 24;
      const near = (p, q, x, y) => {
        const i = (y * w + x) * 4;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            if (same(p, i, q, (ny * w + nx) * 4)) return true;
          }
        }
        return false;
      };
      let diff = 0;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i = (y * w + x) * 4;
          if (same(pa, i, pb, i)) continue;
          if (!near(pa, pb, x, y) || !near(pb, pa, x, y)) diff += 1;
        }
      }
      return diff / (w * h);
    },
    [`data:image/png;base64,${a.toString('base64')}`, `data:image/png;base64,${b.toString('base64')}`],
  );
}

const { base, stop } = await startServer();
const browser = await chromium.launch({ headless: false });
try {
  // 1 and 4: every viewport, both shell modes.
  for (const mode of MODES) {
    for (const viewport of VIEWPORTS) {
      const label = `${viewport.name} ${mode}`;
      const { context, apiRequests } = await newContext(browser, { width: viewport.width, height: viewport.height }, mode, base);
      const page = await context.newPage();
      if (viewport.name === '360x640') {
        await page.goto(base);
        const card = page.getByRole('article', { name: 'Solitaire' });
        await card.waitFor({ timeout: 30000 });
        check(await card.getByRole('link', { name: 'Play Solitaire' }).isVisible(), `${label}: the library offers Solitaire`);
        await capture(page, { path: join(SHOTS, `library-${label.replace(' ', '-')}.png`) });
      }
      await openTable(page, base);
      const m = await measure(page);
      results.viewports[label] = m;
      check(m.piles === 13, `${label}: 13 piles drawn (${m.arrangement}, ${m.chrome}, card ${m.cardWidth}px)`);
      check(m.scroll.width <= m.scroll.vw && m.scroll.height <= m.scroll.vh, `${label}: no scrolling (${m.scroll.width}x${m.scroll.height} in ${m.scroll.vw}x${m.scroll.vh})`);
      check(m.outside.length === 0, `${label}: every card inside the screen${m.outside.length ? ` (${m.outside.join(', ')})` : ''}`);
      check(m.stretched.length === 0, `${label}: no card stretched${m.stretched.length ? ` (${m.stretched.join(', ')})` : ''}`);
      check(m.small.length === 0, `${label}: bar buttons at least 48 px${m.small.length ? ` (${m.small.join('; ')})` : ''}`);
      if (viewport.width === 360) {
        check(m.rankPx >= 16 && m.suitPx >= 14 && m.indexBottom <= 24, `${label}: index readable (rank ${m.rankPx}px, suit ${m.suitPx}px, within the top ${m.indexBottom.toFixed(1)}px)`);
      }
      check(apiRequests.length === 0, `${label}: no request to the API (${apiRequests.length})`);
      const shot = await capture(page, { path: join(SHOTS, `${viewport.name}-${mode}.png`) });

      if (BASELINE_VIEWPORTS.includes(viewport.name)) {
        const file = join(BASELINES, `${viewport.name}-${mode}.png`);
        if (UPDATE || !existsSync(file)) {
          mkdirSync(BASELINES, { recursive: true });
          writeFileSync(file, shot);
          results.baselines[label] = 'written';
          console.log(`note ${label}: baseline written to ${file}`);
        } else {
          const ratio = await diffRatio(page, shot, readFileSync(file));
          results.baselines[label] = ratio;
          check(ratio <= 0.005, `${label}: matches its visual baseline (${(ratio * 100).toFixed(3)} % of pixels differ)`);
        }
      }
      await context.close();
    }
  }

  // 2: rotation, fold and resize keep the game; a reload resumes the deal.
  {
    const { context } = await newContext(browser, { width: 360, height: 640 }, 'light', base);
    const page = await context.newPage();
    await openTable(page, base);
    const before = await tableCards(page);
    const steps = [];
    for (const [width, height] of [[640, 360], [673, 841], [841, 673], [280, 653], [1440, 900], [360, 640]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(250);
      const m = await measure(page);
      const same = (await tableCards(page)) === before;
      steps.push({ width, height, arrangement: m.arrangement, same });
      check(same && m.outside.length === 0, `resize to ${width}x${height}: the same game, every card inside (${m.arrangement})`);
      await capture(page, { path: join(SHOTS, `rotate-${width}x${height}.png`) });
    }
    await page.reload();
    await openTable(page, base);
    const resumed = (await tableCards(page)) === before;
    check(resumed, 'reload: resumes the same deal');
    results.rotation = { steps, resumed };
    await context.close();
  }

  // 3: the longest column at 360 x 640, under a bar as tall as the shell's play header.
  {
    const { context } = await newContext(browser, { width: 360, height: 640 }, 'light', base);
    const page = await context.newPage();
    const header = await (async () => {
      await openTable(page, base);
      return page.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height));
    })();
    await page.goto(`${base}/e2e/solitaire/harness.html?position=longest&header=${header}`);
    await page.waitForSelector('[data-pile="T6"] [data-card]');
    await page.evaluate(() => document.fonts.ready);
    const column = await page.evaluate(() =>
      [...document.querySelectorAll('[data-pile="T6"] [data-card]')].map((el) => ({ card: el.dataset.card, ...el.getBoundingClientRect().toJSON() })),
    );
    const m = await measure(page);
    const strips = column.slice(1).map((c, i) => Math.round(c.y - column[i].y));
    const downStrips = strips.slice(0, 6);
    const upStrips = strips.slice(6);
    const last = column[column.length - 1];
    results.longest = { header, cards: column.length, strips, bottom: last.bottom };
    check(column.length === 19, `longest column: 19 cards (${column.length})`);
    check(last.bottom <= 640 && m.scroll.height <= 640, `longest column: fits 360x640 without scrolling (bottom ${last.bottom}, header ${header}px)`);
    check(Math.min(...downStrips) >= 4 && Math.min(...upStrips) >= 24, `longest column: strips face-down ${Math.min(...downStrips)}px >= 4, face-up ${Math.min(...upStrips)}px >= 24`);
    await capture(page, { path: join(SHOTS, 'longest-360x640.png') });
    await context.close();
  }
} finally {
  await browser.close();
  stop();
}

writeFileSync(join(SHOTS, 'results.json'), JSON.stringify({ failures, ...results }, null, 2));
console.log(failures.length === 0 ? '\nAll Solitaire board checks passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
