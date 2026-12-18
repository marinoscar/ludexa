#!/usr/bin/env node
// Retro Adventure on every screen (#94), end to end, in a real headful Chromium (never
// headless: AGENTS.md), against the Vite dev server:
//
//   npm run e2e:retro-adventure-screen --workspace=web   # = xvfb-run -a node e2e/retro-adventure-screen.e2e.mjs
//
// Every request off the dev server (and to /api) is refused and counted; the count must be 0.
// What it proves (UX-01 and the lifecycle):
//  1. Compact portrait, phone landscape, a foldable's cover and unfolded screens, a tablet and
//     a desktop: the whole 8:5 picture is on screen, the touch controls never cover it, and
//     the scale is a whole number where practical.
//  2. Rotation and folding resize the picture without restarting the game (the same canvas,
//     the clock goes on, the hero stays where he was).
//  3. Full screen from the pause menu (a click), a larger picture, and back.
//  4. The screen wake lock is held only while playing and released on pause and exit.
//  5. Sound starts on the first key press, keeps working with the network off, and every
//     audio context is closed after leaving the game.
//  6. A lost WebGL picture restarts the level on the canvas renderer from the checkpoint,
//     with no black screen and the saved campaign unchanged.
// Screenshots go to SHOTS_DIR (default e2e/results/retro-adventure-screen/).
//     at compact (360 × 740), landscape (844 × 390) and desktop (1280 × 800) sizes.
// Screenshots go to SHOTS_DIR (default e2e/results/retro-adventure-menus/).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5319);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'retro-adventure-screen'));
mkdirSync(SHOTS, { recursive: true });

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
  process.exit(2);
}

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  return ok;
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

const server = await startServer();
const browser = await chromium.launch({ headless: false });
const origin = new URL(server.base).origin;
const offsite = [];
const errors = [];

/** Records the wake lock and every audio context the page makes. */
function instrument() {
  window.__wake = { requests: 0, releases: 0, held: 0 };
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request: async () => {
        window.__wake.requests += 1;
        window.__wake.held += 1;
        const listeners = [];
        const s = {
          released: false,
          release: async () => {
            if (s.released) return;
            s.released = true;
            window.__wake.releases += 1;
            window.__wake.held -= 1;
            for (const l of listeners) l();
          },
          addEventListener: (_t, l) => listeners.push(l),
        };
        return s;
      },
    },
  });
  window.__audio = [];
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Original = window[name];
    if (!Original) continue;
    window[name] = class extends Original {
      constructor(...args) {
        super(...args);
        window.__audio.push(this);
      }
    };
  }
}

async function newPage(options) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, ...options });
  await signInDevice(ctx, server.base);
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith('/api')) {
      offsite.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  await ctx.addInitScript(instrument);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e.stack ?? e)));
  return { ctx, p };
}

const stageOf = (p) => p.locator('[data-adventure-stage]');
const clockOf = async (p) => Number((await stageOf(p).getAttribute('data-clock-ms')) ?? 0);
const heroOf = async (p) => JSON.parse((await stageOf(p).getAttribute('data-hero')) || '{}');
async function openGame(p, mode = 'classic') {
  await p.goto(`${server.base}/play/retro-adventure?mode=${mode}`);
  await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
  await p.waitForFunction(() => (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '', null, { timeout: 30000 });
}
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

/** The picture is whole, on screen, 8:5, and no touch control covers it. */
async function layoutOk(p, name, viewport) {
  await p.waitForTimeout(400);
  const box = await stageOf(p).boundingBox();
  const fit = await p.locator('[data-stage-fit]').evaluate((el) => ({ scale: el.dataset.stageScale, integer: el.dataset.stageInteger }));
  const inside = box && box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= viewport.width + 0.5 && box.y + box.height <= viewport.height + 0.5;
  const ratio = box ? box.width / box.height : 0;
  const controls = [];
  for (const el of await p.locator('[data-touch="dpad"], [data-touch="jump"], [data-touch="action"], [data-touch-controls] button').all()) {
    const b = await el.boundingBox();
    if (b && b.width > 0) controls.push(b);
  }
  const covered = controls.filter((c) => overlaps(c, box));
  check(Boolean(inside) && Math.abs(ratio - 1.6) < 0.03 && box.width >= 200, `${name}: the whole 8:5 picture is on screen (${box ? `${Math.round(box.width)} × ${Math.round(box.height)} at ${Math.round(box.x)},${Math.round(box.y)}` : 'none'}; scale ${fit.scale}${fit.integer === 'true' ? ', whole number' : ''})`);
  check(covered.length === 0, `${name}: no touch control covers the picture (${controls.length} controls)`);
  return { box, fit };
}

try {
  // 1 and 2. Screens, rotation and folding.
  const screens = [
    ['compact-portrait', { width: 360, height: 740 }, true],
    ['phone-landscape', { width: 844, height: 390 }, true],
    ['fold-cover', { width: 280, height: 653 }, true],
    ['fold-unfolded', { width: 673, height: 841 }, true],
    ['tablet', { width: 1024, height: 768 }, true],
    ['desktop', { width: 1280, height: 800 }, false],
    // #188: the bigger the screen, the bigger the picture.
    ['phone-portrait-390', { width: 390, height: 844 }, true],
    ['tablet-portrait', { width: 768, height: 1024 }, true],
    ['foldable-browser', { width: 690, height: 600 }, true],
    ['foldable-900', { width: 900, height: 1000 }, true],
    ['desktop-1440', { width: 1440, height: 900 }, false],
    ['desktop-4k', { width: 3840, height: 2160 }, false],
  ];
  for (const [name, viewport, touch] of screens) {
    const { ctx, p } = await newPage({ viewport, hasTouch: touch, isMobile: touch });
    await openGame(p);
    const { box } = await layoutOk(p, name, viewport);
    // #188: the picture takes most of the screen in one direction (no fixed cap, controls beside or below).
    const placement = (await p.locator('[data-touch-controls]').getAttribute('data-touch-placement').catch(() => null)) ?? 'none';
    const share = box ? Math.max(box.width / viewport.width, box.height / viewport.height) : 0;
    check(share >= 0.55, `${name}: the picture grows with the screen (${Math.round(share * 100)}% of the ${share === (box?.width ?? 0) / viewport.width ? 'width' : 'height'}; controls ${placement})`);
    const scrolls = await p.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 1);
    check(!scrolls, `${name}: the page does not scroll during play`);
    await p.screenshot({ path: join(SHOTS, `${name}.png`) });
    await ctx.close();
  }
  console.log('     (each size: screenshot written)');

  {
    const { ctx, p } = await newPage({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    await openGame(p);
    await p.waitForTimeout(2500);
    await p.evaluate(() => {
      window.__canvas = document.querySelector('[data-adventure-stage] canvas');
    });
    const before = { clock: await clockOf(p), hero: await heroOf(p) };
    const steps = [
      ['rotated to landscape', { width: 740, height: 360 }],
      ['rotated back to portrait', { width: 360, height: 740 }],
      ['unfolded', { width: 673, height: 841 }],
      ['folded to the cover screen', { width: 280, height: 653 }],
    ];
    let last = before.clock;
    for (const [what, viewport] of steps) {
      await p.setViewportSize(viewport);
      const { box } = await layoutOk(p, what, viewport);
      void box;
      const same = await p.evaluate(() => window.__canvas?.isConnected === true && document.querySelector('[data-adventure-stage] canvas') === window.__canvas);
      const clock = await clockOf(p);
      const hero = await heroOf(p);
      check(same && clock >= last && hero.level === before.hero.level, `${what}: the same game goes on (same canvas: ${same}; clock ${last} → ${clock} ms; level ${hero.level})`);
      last = clock;
    }
    await p.screenshot({ path: join(SHOTS, 'folded-after-rotation.png') });
    await ctx.close();
  }

  // 3, 4 and 5. Desktop: full screen, wake lock, sound.
  {
    const { ctx, p } = await newPage({ viewport: { width: 1280, height: 800 } });
    await openGame(p);
    await p.waitForTimeout(600);
    const wake = () => p.evaluate(() => ({ ...window.__wake }));
    check((await wake()).held === 1, `the screen is kept awake while playing (${JSON.stringify(await wake())})`);
    await stageOf(p).focus();
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => document.querySelector('[data-adventure-stage]')?.getAttribute('data-audio') === 'running', null, { timeout: 5000 }).catch(() => undefined);
    check((await stageOf(p).getAttribute('data-audio')) === 'running', `a key press starts the sound (${await stageOf(p).getAttribute('data-audio')})`);

    await p.keyboard.press('Escape');
    await p.locator('[data-pause-menu]').waitFor({ timeout: 5000 });
    await p.waitForTimeout(300);
    check((await wake()).held === 0, 'pausing releases the wake lock');
    const small = (await stageOf(p).boundingBox()).width;
    await p.locator('[data-pause-menu]').getByRole('button', { name: 'Full screen' }).click();
    await p.waitForFunction(() => document.fullscreenElement?.getAttribute('data-game') === 'retro-adventure', null, { timeout: 5000 }).catch(() => undefined);
    const full = await p.evaluate(() => document.fullscreenElement?.getAttribute('data-game') ?? null);
    if (full) {
      await p.waitForTimeout(600);
      const big = (await stageOf(p).boundingBox()).width;
      check(big > small, `Full screen from the pause menu fills more of the screen (${Math.round(small)} → ${Math.round(big)} px wide)`);
      await p.screenshot({ path: join(SHOTS, 'desktop-fullscreen.png') });
      await p.locator('[data-pause-menu]').getByRole('button', { name: 'Leave full screen' }).click();
      await p.waitForFunction(() => document.fullscreenElement === null, null, { timeout: 5000 });
      check(true, 'Leave full screen returns to the window');
    } else {
      // Some displays refuse full screen; the game must say so and go on.
      check((await p.locator('[data-fullscreen-refused]').count()) === 1, 'full screen was refused here, and the menu says so (the game goes on)');
    }
    await p.locator('[data-pause-menu]').getByRole('button', { name: 'Resume' }).click();
    await p.waitForTimeout(400);
    check((await wake()).held === 1, 'resuming holds the wake lock again');

    // Sound with the network off: the game, its sounds and their decoding are all on the device.
    await ctx.setOffline(true);
    await stageOf(p).focus();
    await p.keyboard.down('ArrowLeft');
    await p.waitForTimeout(1000);
    await p.keyboard.up('ArrowLeft');
    const offline = { audio: await stageOf(p).getAttribute('data-audio'), clock: await clockOf(p) };
    check(offline.audio === 'running' && offline.clock > 0, `with the network off the game plays and its sound runs (${JSON.stringify(offline)})`);
    await ctx.setOffline(false);

    // Leaving the game: nothing plays and the screen may sleep.
    await p.getByRole('link', { name: 'Back to the library' }).click();
    await p.waitForURL((url) => url.pathname === '/', { timeout: 10000 });
    await p.waitForTimeout(800);
    const after = await p.evaluate(() => ({ states: window.__audio.map((c) => c.state), wake: { ...window.__wake } }));
    check(after.states.length > 0 && after.states.every((s) => s === 'closed'), `after leaving, every audio context is closed (${after.states.join(', ')})`);
    check(after.wake.held === 0, 'and the wake lock is released');
    await ctx.close();
  }

  // 6. A lost WebGL picture.
  {
    const { ctx, p } = await newPage({ viewport: { width: 1280, height: 800 } });
    await openGame(p);
    await p.waitForTimeout(3000);
    const renderer = await stageOf(p).getAttribute('data-renderer');
    if (renderer !== 'webgl') {
      check(false, `the picture is drawn with WebGL here, so a loss can be tested (${renderer})`);
    } else {
      const before = { clock: await clockOf(p), hero: await heroOf(p) };
      const lost = await p.evaluate(() => {
        const canvas = document.querySelector('[data-adventure-stage] canvas');
        const gl = canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl');
        const ext = gl?.getExtension('WEBGL_lose_context');
        if (!ext) return false;
        ext.loseContext();
        return true;
      });
      check(lost, 'the WebGL picture can be lost on purpose (WEBGL_lose_context)');
      const saw = await p.locator('[data-recovering]').waitFor({ timeout: 5000 }).then(() => true, () => false);
      await p.waitForFunction(() => document.querySelector('[data-adventure-stage]')?.getAttribute('data-renderer') === 'canvas', null, { timeout: 30000 }).catch(() => undefined);
      await p.waitForTimeout(1500);
      const now = { renderer: await stageOf(p).getAttribute('data-renderer'), clock: await clockOf(p), hero: await heroOf(p) };
      check(now.renderer === 'canvas' && now.hero.level === before.hero.level && now.clock >= before.clock, `the level restarts on the canvas renderer from the checkpoint${saw ? ', after saying so' : ''} (${JSON.stringify(before)} → ${JSON.stringify(now)})`);
      // Not a black screen: the picture has many colours.
      const colours = await p.evaluate(() => {
        const c = document.querySelector('[data-adventure-stage] canvas');
        const probe = document.createElement('canvas');
        probe.width = 64;
        probe.height = 40;
        const g = probe.getContext('2d');
        g.drawImage(c, 0, 0, 64, 40);
        const d = g.getImageData(0, 0, 64, 40).data;
        const seen = new Set();
        for (let i = 0; i < d.length; i += 4) seen.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
        return seen.size;
      });
      check(colours > 4, `the recovered picture is drawn, not black (${colours} colours)`);
      await p.screenshot({ path: join(SHOTS, 'recovered-canvas.png') });
      const rows = await p.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('ludexa');
            open.onsuccess = () => {
              const req = open.result.transaction('sessions').objectStore('sessions').getAll();
              req.onsuccess = () => {
                const found = req.result.filter((r) => r.gameId === 'retro-adventure' && r.status === 'active').map((r) => JSON.parse(r.stateJson).game);
                open.result.close();
                resolve(found.map((g) => ({ level: g.level, status: g.status, elapsedMs: g.elapsedMs })));
              };
            };
          }),
      );
      check(rows.length === 1 && rows[0].level === before.hero.level && rows[0].status === 'playing', `the saved campaign is unchanged (${JSON.stringify(rows)})`);
    }
    await ctx.close();
  }

  check(errors.length === 0, `no page error (${errors.join(' | ') || 'none'})`);
  const leaked = offsite.filter((url) => !isBackupSync(url));
  check(leaked.length === 0, `no request left the dev server, besides the app's backup sync (${leaked.join(', ') || 'none'})`);
} finally {
  await browser.close();
  server.stop();
}

if (failures.length > 0) {
  console.error(`\nRetro Adventure screen e2e: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nRetro Adventure screen e2e: all checks passed.');
