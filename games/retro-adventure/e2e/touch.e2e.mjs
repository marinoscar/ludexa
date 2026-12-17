#!/usr/bin/env node
// IN-02 (#87): real multi-touch on the on-screen controller drives the hero, in a
// real headful Chromium (never headless: AGENTS.md) with touch emulation. Touches go
// through CDP Input.dispatchTouchEvent, so Chromium makes real pointer events (one
// pointerId per finger, pointer capture, pointercancel):
//  - D-pad Right held + Jump is a running jump; Action added and held with both;
//  - the three fingers are released in every order, and what stays held is exactly
//    what the remaining fingers hold;
//  - a drag across the D-pad changes direction; a cancelled touch and a disabled
//    controller (pause) leave nothing stuck;
//  - in landscape and portrait the controls never overlap the picture, the picture
//    (with the health and time row it draws) is wholly on screen at 8:5, and every
//    gameplay target is at least 56 px.
//
//   xvfb-run -a node games/retro-adventure/e2e/touch.e2e.mjs     (NODE_PATH holds Playwright)
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME, loadChromium, serveHarness } from './lib/serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(HERE, 'results'));
mkdirSync(SHOTS, { recursive: true });
const chromium = loadChromium();
const server = await serveHarness(join(HERE, 'touch-harness.tsx'), { packDir: join(GAME, 'fixtures/pack-original') });

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};
const browser = await chromium.launch({ headless: false });
const until = async (page, predicate, arg, timeout = 15000) => {
  try {
    await page.waitForFunction(predicate, arg, { timeout, polling: 50 });
    return true;
  } catch {
    return false;
  }
};

async function open(viewport) {
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const state = { foreign: [], errors: [] };
  await page.route(
    (url) => url.origin !== server.origin,
    (route) => {
      state.foreign.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  page.on('pageerror', (e) => state.errors.push(String(e.stack ?? e)));
  await page.goto(`${server.origin}/`);
  await page.waitForSelector('body[data-ready="true"]', { state: 'attached' });
  const cdp = await context.newCDPSession(page);
  return { context, page, state, cdp };
}

const centre = async (page, selector, dx = 0, dy = 0) => {
  const b = await page.locator(selector).boundingBox();
  return { x: b.x + b.width / 2 + dx, y: b.y + b.height / 2 + dy };
};

/** A multi-finger touch screen: start and move list every finger down; end lists the finger lifted. */
function fingers(cdp) {
  const down = new Map();
  const points = () => [...down.entries()].map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 4, radiusY: 4, force: 1 }));
  return {
    async start(id, at) {
      down.set(id, at);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points() });
    },
    async move(id, at) {
      down.set(id, at);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points() });
    },
    async end(id) {
      // Chromium's touchEnd releases the points it lists (the others stay down).
      const at = down.get(id);
      down.delete(id);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: at.x, y: at.y, id, radiusX: 4, radiusY: 4, force: 1 }] });
    },
    async cancel() {
      down.clear();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    },
  };
}

const lastHeld = (page) => page.evaluate(() => window.tc.ticks.at(-1)?.held ?? []);
const actions = (page) => page.evaluate(() => [...new Set(window.tc.ticks.map((t) => t.action).filter(Boolean))]);
const settle = (page) => until(page, () => ['stand', 'crouch', 'stoop'].includes(window.tc.session()?.probe()?.action ?? ''), undefined, 6000);
const tick = (page) => page.waitForTimeout(200);

try {
  {
    const { context, page, state, cdp } = await open({ width: 915, height: 412 });
    await page.evaluate(() => window.tc.start(1));
    check(await until(page, () => window.tc.events.some((e) => e.type === 'levelStarted')), 'level 1 starts inside the touch controller');
    await page.waitForTimeout(700);
    const f = fingers(cdp);
    const right = await centre(page, '[data-touch="dpad"]', 55, 0);
    const jump = await centre(page, '[data-touch="jump"]');
    const action = await centre(page, '[data-touch="action"]');

    // D-pad Right held, then Jump: a running jump.
    await page.evaluate(() => window.tc.clearLog());
    await f.start(1, right);
    await until(page, () => window.tc.session()?.probe()?.action === 'running', undefined, 3000);
    await f.start(2, jump);
    await page.waitForTimeout(250);
    await f.end(2);
    await page.waitForTimeout(700);
    await f.end(1);
    const runjump = await actions(page);
    check(runjump.includes('runjump'), `D-pad Right held + Jump is a running jump (${runjump.join(', ')})`);
    await settle(page);

    // Three fingers: Right + Jump + Action, released in every order.
    const orders = [
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3],
      [2, 3, 1],
      [3, 1, 2],
      [3, 2, 1],
    ];
    const of = { 1: 'right', 2: 'up', 3: 'action' };
    const at = { 1: right, 2: jump, 3: action };
    let allOrders = true;
    for (const order of orders) {
      await f.start(1, at[1]);
      await f.start(2, at[2]);
      await f.start(3, at[3]);
      await tick(page);
      const all = await lastHeld(page);
      if (all.join() !== 'action,right,up') {
        allOrders = false;
        console.log(`     three fingers held ${all.join(',')}`);
      }
      const left = new Set([1, 2, 3]);
      for (const id of order) {
        await f.end(id);
        left.delete(id);
        await tick(page);
        const expect = [...left].map((i) => of[i]).sort().join();
        const got = (await lastHeld(page)).join();
        if (got !== expect) {
          allOrders = false;
          console.log(`     order ${order.join('')}: after lifting ${id} held "${got}", expected "${expect}"`);
        }
      }
      await settle(page);
    }
    check(allOrders, 'Right + Jump + Action held together, then lifted in all 6 orders: each lift releases only its own finger');
    const pressed = await page.evaluate(() => document.querySelector('[data-touch="action"]').getAttribute('aria-pressed'));
    check(pressed === 'false', 'no control stays highlighted after the fingers lift');

    // Drag across the D-pad: Left, then Up-Left, then Right.
    await page.evaluate(() => window.tc.clearLog());
    await f.start(4, await centre(page, '[data-touch="dpad"]', -55, 0));
    await tick(page);
    const l = (await lastHeld(page)).join();
    await f.move(4, await centre(page, '[data-touch="dpad"]', -45, -45));
    await tick(page);
    const ul = (await lastHeld(page)).join();
    await f.move(4, await centre(page, '[data-touch="dpad"]', 120, 0)); // past the pad's edge
    await tick(page);
    const r = (await lastHeld(page)).join();
    await f.end(4);
    await tick(page);
    const none = (await lastHeld(page)).join();
    check(l === 'left' && ul === 'left,up' && r === 'right' && none === '', `a drag across the D-pad follows the finger (${l} → ${ul} → ${r} → "${none}")`);
    await settle(page);

    // A cancelled touch releases everything it held.
    await f.start(5, right);
    await f.start(6, action);
    await tick(page);
    await f.cancel();
    await tick(page);
    check((await lastHeld(page)).length === 0, 'touchcancel (pointercancel) leaves nothing held');
    await settle(page);

    // Disabled (as while paused): a finger down is dropped, and pressing does nothing.
    await f.start(7, jump);
    await tick(page);
    await page.evaluate(() => window.tc.setEnabled(false));
    await tick(page);
    const whilePaused = await lastHeld(page);
    await f.start(8, action);
    await tick(page);
    const pressWhilePaused = await lastHeld(page);
    await f.end(8);
    await f.end(7);
    await page.evaluate(() => window.tc.setEnabled(true));
    await tick(page);
    check(whilePaused.length === 0 && pressWhilePaused.length === 0, 'a paused controller drops held fingers and ignores new ones');
    check((await lastHeld(page)).length === 0, 'after resume nothing replays');

    // Pause and Time buttons are edges.
    await page.evaluate(() => window.tc.clearLog());
    await f.start(9, await centre(page, '[data-touch="pause"]'));
    await f.end(9);
    await f.start(9, await centre(page, '[data-touch="info"]'));
    await f.end(9);
    await tick(page);
    const edges = await page.evaluate(() => window.tc.edges);
    check(edges.includes('pause') && edges.includes('info'), `the Pause and Time buttons send their edges (${edges.join(', ')})`);

    await page.screenshot({ path: join(SHOTS, 'touch-landscape.png') });
    check(state.foreign.length === 0, `no request left the origin (${state.foreign.join(', ') || 'none'})`);
    check(state.errors.length === 0, `no page error (${state.errors.slice(0, 2).join(' | ') || 'none'})`);
    await page.evaluate(() => window.tc.session()?.destroy());
    await context.close();
  }

  // Layouts: the controls never overlap the picture; targets are large enough.
  for (const [name, viewport] of [
    ['phone landscape', { width: 915, height: 412 }],
    ['phone portrait', { width: 412, height: 915 }],
    ['tablet landscape', { width: 1280, height: 800 }],
  ]) {
    const { context, page } = await open(viewport);
    await page.evaluate(() => window.tc.start(1));
    await until(page, () => window.tc.events.some((e) => e.type === 'levelStarted'));
    await page.waitForTimeout(500);
    const layout = await page.evaluate(() => {
      const rect = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      };
      const stage = rect(document.querySelector('[data-adventure-stage] canvas'));
      const controls = [...document.querySelectorAll('[data-touch]')].map((el) => ({ name: el.getAttribute('data-touch'), ...rect(el) }));
      return { stage, controls, scrollW: document.documentElement.scrollWidth, innerW: innerWidth, innerH: innerHeight };
    });
    const overlap = layout.controls.filter((c) => c.x < layout.stage.x + layout.stage.w && c.x + c.w > layout.stage.x && c.y < layout.stage.y + layout.stage.h && c.y + c.h > layout.stage.y);
    check(overlap.length === 0, `${name}: no control covers the picture (${overlap.map((c) => c.name).join(', ') || 'none'})`);
    const small = layout.controls.filter((c) => (['jump', 'action'].includes(c.name) ? Math.min(c.w, c.h) < 56 : Math.min(c.w, c.h) < 48));
    check(small.length === 0, `${name}: Jump and Action at least 56 px, the rest at least 48 px (${small.map((c) => `${c.name} ${Math.round(c.w)}×${Math.round(c.h)}`).join(', ') || 'all fit'})`);
    check(layout.stage.w >= Math.min(viewport.width, viewport.height) * 0.5, `${name}: the picture keeps a readable size (${Math.round(layout.stage.w)}×${Math.round(layout.stage.h)})`);
    check(layout.scrollW <= layout.innerW, `${name}: nothing scrolls sideways`);
    check(layout.stage.y >= 0 && layout.stage.y + layout.stage.h <= layout.innerH + 0.5, `${name}: the whole picture, its health and time row included, is on screen (${Math.round(layout.stage.y)}–${Math.round(layout.stage.y + layout.stage.h)} of ${layout.innerH})`);
    check(Math.abs(layout.stage.w / layout.stage.h - 1.6) < 0.02, `${name}: the picture keeps 8:5 (${(layout.stage.w / layout.stage.h).toFixed(3)})`);
    await page.screenshot({ path: join(SHOTS, `touch-${name.replace(/ /g, '-')}.png`) });
    await page.evaluate(() => window.tc.session()?.destroy());
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nIN-02 touch: all checks passed');
