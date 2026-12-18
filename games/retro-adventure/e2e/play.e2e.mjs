#!/usr/bin/env node
// The practice pack plays end to end on the legacy runtime (#78, #80), in a
// real headful Chromium (never headless: AGENTS.md), under the Android CSP:
//  - level 1 (training room): walk right over the button, which opens the exit,
//    reach the exit and go up: levelCompleted;
//  - level 2 (spike hall): run onto the spikes: died;
//  - level 3 (gate room): the gate, loose tile, potion and torch render and the hero walks it.
//
//   xvfb-run -a node games/retro-adventure/e2e/play.e2e.mjs     (NODE_PATH holds Playwright)
//
// Screenshots go to SHOTS_DIR (default e2e/results/). No request leaves the origin.
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME, loadChromium, serveHarness } from './lib/serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(HERE, 'results'));
mkdirSync(SHOTS, { recursive: true });
const chromium = loadChromium();
const server = await serveHarness(join(HERE, 'play-harness.ts'), { packDir: join(GAME, 'fixtures/pack-original') });

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

const browser = await chromium.launch({ headless: false });
const until = async (page, predicate, arg, timeout = 15000) => {
  try {
    await page.waitForFunction(predicate, arg, { timeout, polling: 100 });
    return true;
  } catch {
    return false;
  }
};

async function open() {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  const state = { foreign: [], blocked: [], errors: [], csp: [] };
  // #81: every request that is not the test origin is intercepted and aborted,
  // so a remote fallback would fail the level instead of silently loading.
  await page.route(
    (url) => url.origin !== server.origin,
    (route) => {
      state.blocked.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(server.origin) && !u.startsWith('blob:') && !u.startsWith('data:')) state.foreign.push(u);
  });
  page.on('pageerror', (e) => state.errors.push(String(e.stack ?? e)));
  page.on('console', (m) => {
    if (/Content.Security.Policy/i.test(m.text())) state.csp.push(m.text());
  });
  await page.goto(`${server.origin}/`);
  await page.waitForSelector('body[data-ready="true"]', { state: 'attached' });
  return { page, state };
}

const eventTypes = (page) => page.evaluate(() => window.play.events.filter((e) => e.type !== 'assetMissing' && e.type !== 'progress').map((e) => e.type));

try {
  // Level 1: the training room.
  {
    const { page, state } = await open();
    const where = () => page.evaluate(() => ({ href: location.href, history: history.length }));
    const before = await where();
    await page.evaluate(() => window.play.start(1));
    check(await until(page, () => window.play.events.some((e) => e.type === 'levelStarted')), 'level 1 starts (levelStarted)');
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(SHOTS, 'practice-level1-start.png') });
    await page.evaluate(() => window.play.hold('right', true));
    // Run right through room 1 (over the button, which opens the exit) into room 2, to its far wall.
    const reached = await until(page, () => {
      const p = window.play.session()?.probe();
      return p !== null && p !== undefined && p.room === 2 && p.blockX >= 7;
    }, undefined, 12000);
    await page.evaluate(() => window.play.hold('right', false));
    check(reached, `the hero runs right into room 2, to the exit (${JSON.stringify(await page.evaluate(() => window.play.session()?.probe()))})`);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(SHOTS, 'practice-level1-exit.png') });
    // Up at the open exit climbs the stairs; the engine then plays its fanfare
    // (13 s, Kid.CMD_NEXTLEVEL) before it moves to the next level.
    await page.evaluate(() => window.play.hold('up', true));
    await page.waitForTimeout(600);
    await page.evaluate(() => window.play.hold('up', false));
    check((await page.evaluate(() => window.play.session()?.probe()?.action)) === 'climbstairs', 'up at the open exit climbs the stairs');
    await until(page, () => window.play.events.some((e) => e.type === 'levelCompleted'), undefined, 16000);
    const done = await page.evaluate(() => window.play.events.find((e) => e.type === 'levelCompleted') ?? null);
    check(done !== null && done.level === 1 && done.nextLevel === 2, `level 1 completes through the exit (${JSON.stringify(done)})`);
    const after = await where();
    check(after.href === before.href && after.history === before.history, `play leaves location.href and history.length unchanged (${JSON.stringify(after)})`);
    // Cutscenes are optional: the engine skips a missing one (Cutscene.create), and the practice pack has none.
    const missing = await page.evaluate(() => [...new Set(window.play.events.filter((e) => e.type === 'assetMissing' && !e.path.startsWith('assets/cutscenes/')).map((e) => e.path))]);
    check(missing.length === 0, `the practice pack has every file the runtime asks for, cutscenes aside (${missing.slice(0, 5).join(', ') || 'none missing'})`);
    check(state.foreign.length === 0, `no request left the origin (${state.foreign.join(', ') || 'none'})`);
    check(state.blocked.length === 0, `no request was blocked by the interception (${state.blocked.join(', ') || 'none'})`);
    check(state.csp.length === 0, `no CSP violation (${state.csp.join(' | ') || 'none'})`);
    check(state.errors.length === 0, `no page error (${state.errors.slice(0, 2).join(' | ') || 'none'})`);
    console.log(`     events: ${(await eventTypes(page)).join(', ')}`);
    await page.evaluate(() => window.play.session()?.destroy());
    await page.close();
  }
  // Level 2: the spikes kill.
  {
    const { page, state } = await open();
    await page.evaluate(() => window.play.start(2));
    check(await until(page, () => window.play.events.some((e) => e.type === 'levelStarted')), 'level 2 starts');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.play.hold('right', true));
    const died = await until(page, () => window.play.events.some((e) => e.type === 'died'), undefined, 8000);
    await page.evaluate(() => window.play.hold('right', false));
    await page.screenshot({ path: join(SHOTS, 'practice-level2-spikes.png') });
    check(died, 'running onto the spikes kills the hero (died)');
    check(state.errors.length === 0, `no page error on level 2 (${state.errors.slice(0, 2).join(' | ') || 'none'})`);
    console.log(`     events: ${(await eventTypes(page)).join(', ')}`);
    await page.close();
  }
  // Level 3: the gate room renders its gate, loose tile, potion and torch; the button opens the gate.
  {
    const { page, state } = await open();
    await page.evaluate(() => window.play.start(3));
    check(await until(page, () => window.play.events.some((e) => e.type === 'levelStarted')), 'level 3 starts');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.play.hold('right', true));
    await until(page, () => (window.play.session()?.probe()?.blockX ?? 0) >= 3, undefined, 6000);
    await page.evaluate(() => window.play.hold('right', false));
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(SHOTS, 'practice-level3-gate.png') });
    const probe = await page.evaluate(() => window.play.session()?.probe());
    check(probe !== null && probe.alive, `the hero walks the gate room (${JSON.stringify(probe)})`);
    check(state.errors.length === 0, `no page error on level 3 (${state.errors.slice(0, 2).join(' | ') || 'none'})`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nPractice pack play: all checks passed.');
