#!/usr/bin/env node
// IN-01 (#86): the keyboard drives the hero through the real keyboard source,
// the input core and the legacy runtime, in a real headful Chromium (never
// headless: AGENTS.md), with Playwright's keyboard (trusted key events):
//  - the arrows run, Up jumps, Right then Up is a running jump;
//  - Shift held makes a careful step (Shift + arrow); either Shift holds the action;
//  - rapid taps of an arrow each reach the hero;
//  - a remap (W A S D, then a custom key) applies at once;
//  - Esc pauses and the game stops reading keys; resume gives play back;
//  - the window losing focus releases every key and pauses;
//  - keys typed in a text field, Tab, and Ctrl shortcuts never reach the hero.
//
//   xvfb-run -a node games/retro-adventure/e2e/keyboard.e2e.mjs     (NODE_PATH holds Playwright)
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME, loadChromium, serveHarness } from './lib/serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(HERE, 'results'));
mkdirSync(SHOTS, { recursive: true });
const chromium = loadChromium();
const server = await serveHarness(join(HERE, 'keyboard-harness.ts'), { packDir: join(GAME, 'fixtures/pack-original') });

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

async function open(level) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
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
  await page.evaluate((l) => window.kb.start(l), level);
  const started = await until(page, () => window.kb.state().playing);
  check(started, `level ${level} starts and the stage has focus`);
  await page.waitForTimeout(600);
  return { page, state };
}

const probe = (page) => page.evaluate(() => window.kb.session()?.probe() ?? null);
const actions = (page) => page.evaluate(() => [...new Set(window.kb.ticks.map((t) => t.action).filter(Boolean))]);
const heldSeen = (page, action) => page.evaluate((a) => window.kb.ticks.some((t) => t.held.includes(a)), action);
const clear = (page) => page.evaluate(() => window.kb.clearLog());
/** Wait for the hero to stand still again (no held key, a resting action). */
const settle = (page) => until(page, () => ['stand', 'crouch', 'stoop'].includes(window.kb.session()?.probe()?.action ?? ''), undefined, 6000);

try {
  // Level 1, the training room: run, jump, running jump, careful step, both Shifts, taps.
  {
    const { page, state } = await open(1);
    check((await page.evaluate(() => document.activeElement?.id)) === 'game', 'the stage takes focus when play starts');

    // Arrows run.
    const x0 = (await probe(page)).charX;
    await clear(page);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(900);
    await page.keyboard.up('ArrowRight');
    const ran = await actions(page);
    const x1 = (await probe(page)).charX;
    check(ran.includes('startrun') || ran.includes('running'), `Right arrow held starts a run (${ran.join(', ')})`);
    check(x1 !== x0, `the hero moved (charX ${x0} → ${x1})`);
    await settle(page);

    // Up alone: a standing jump.
    await clear(page);
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(300);
    await page.keyboard.up('ArrowUp');
    await page.waitForTimeout(900);
    const jumped = await actions(page);
    check(jumped.some((a) => /jump/.test(a)), `Up makes the hero jump (${jumped.join(', ')})`);
    await settle(page);

    // Running jump: Right held, then Up while running.
    await clear(page);
    await page.keyboard.down('ArrowRight');
    await until(page, () => window.kb.session()?.probe()?.action === 'running', undefined, 3000);
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(250);
    await page.keyboard.up('ArrowUp');
    await page.waitForTimeout(700);
    await page.keyboard.up('ArrowRight');
    const runjump = await actions(page);
    check(runjump.includes('runjump'), `Right then Up is a running jump (${runjump.join(', ')})`);
    await settle(page);

    // Shift held + arrow: a careful step; both Shift keys hold the action.
    // Face left first (a tap of Left turns the hero), so Shift + Left is a step, not a turn.
    const faceRight = (await probe(page)).face;
    for (let i = 0; i < 3 && (await probe(page)).face === faceRight; i += 1) {
      await page.keyboard.down('ArrowLeft');
      await page.waitForTimeout(100);
      await page.keyboard.up('ArrowLeft');
      await settle(page);
      await page.waitForTimeout(200);
    }
    check((await probe(page)).face !== faceRight, 'a short Left press turns the hero round');
    for (const shift of ['ShiftLeft', 'ShiftRight']) {
      await clear(page);
      await page.keyboard.down(shift);
      await page.keyboard.down('ArrowLeft');
      await page.waitForTimeout(700);
      await page.keyboard.up('ArrowLeft');
      await page.keyboard.up(shift);
      const step = await actions(page);
      check(await heldSeen(page, 'action'), `${shift} reaches the hero as the action`);
      check(step.some((a) => /^step/.test(a)) && !step.includes('running'), `${shift} + Left arrow is a careful step, not a run (${step.join(', ')})`);
      await settle(page);
    }
    // Holding both, letting go of one keeps the action held.
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('ShiftRight');
    await page.waitForTimeout(150);
    await page.keyboard.up('ShiftRight');
    await clear(page);
    await page.waitForTimeout(250);
    const stillHeld = await page.evaluate(() => window.kb.ticks.length > 0 && window.kb.ticks.every((t) => t.held.includes('action')));
    await page.keyboard.up('ShiftLeft');
    check(stillHeld, 'with both Shifts down, letting go of one keeps the action held');
    await settle(page);

    // Rapid taps: each one reaches the hero for at least one tick. The simulation
    // ticks every 80 ms, so taps 200 ms apart are separate presses to the hero.
    await clear(page);
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.down('ArrowDown');
      await page.waitForTimeout(15);
      await page.keyboard.up('ArrowDown');
      await page.waitForTimeout(185);
    }
    const taps = await page.evaluate(() => {
      let n = 0;
      let prev = false;
      for (const t of window.kb.ticks) {
        const on = t.held.includes('down');
        if (on && !prev) n += 1;
        prev = on;
      }
      return n;
    });
    check(taps === 5, `five 15 ms taps of Down each reach the hero (${taps} seen)`);
    await settle(page);

    // A remap applies at once: W A S D, then the action moved to K.
    await page.evaluate(() => window.kb.useWasd());
    await clear(page);
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(300);
    await page.keyboard.up('KeyD');
    check(await heldSeen(page, 'right'), 'after W A S D is switched on, D moves right');
    await page.evaluate(() => window.kb.bind('action', 0, 'KeyK'));
    await clear(page);
    await page.keyboard.down('KeyK');
    await page.waitForTimeout(200);
    await page.keyboard.up('KeyK');
    check(await heldSeen(page, 'action'), 'after a remap, K holds the action');
    await page.evaluate(() => window.kb.reset());
    await settle(page);

    // Unrelated page input: a text field, Tab and Ctrl shortcuts never reach the hero.
    await page.click('#field');
    await clear(page);
    await page.keyboard.type('ok');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.up('ShiftLeft');
    await page.waitForTimeout(200);
    const typedValue = await page.$eval('#field', (el) => el.value);
    const leaked = await page.evaluate(() => window.kb.ticks.filter((t) => t.held.length > 0 || t.pressed.length > 0).length);
    check(typedValue === 'ok' && leaked === 0, `keys typed in a text field stay there (value "${typedValue}", ${leaked} ticks with input)`);
    await page.focus('#game');
    await page.keyboard.press('Tab');
    const afterTab = await page.evaluate(() => document.activeElement?.id);
    check(afterTab === 'field', `Tab moves focus off the stage (to ${afterTab})`);
    await page.focus('#game');
    await clear(page);
    await page.keyboard.press('Control+ArrowRight');
    await page.waitForTimeout(200);
    check(!(await heldSeen(page, 'right')), 'Ctrl + Right arrow (a browser shortcut) never reaches the hero');

    // Esc pauses: keys stop reaching the hero until resume.
    await page.focus('#game');
    await page.keyboard.press('Escape');
    check(await until(page, () => window.kb.state().paused, undefined, 2000), 'Esc pauses');
    await clear(page);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(300);
    await page.keyboard.up('ArrowRight');
    check(!(await heldSeen(page, 'right')), 'while paused, the arrows do nothing');
    await page.evaluate(() => window.kb.resume());
    await clear(page);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(300);
    await page.keyboard.up('ArrowRight');
    check(await heldSeen(page, 'right'), 'after resume, the arrows drive the hero again');
    await settle(page);

    // Focus loss: a held key is released and the game pauses.
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(200);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.evaluate(() => document.getElementById('game').blur());
    await page.waitForTimeout(150);
    const afterBlur = await page.evaluate(() => ({ paused: window.kb.state().paused, held: window.kb.session() ? window.kb.ticks.at(-1)?.held ?? [] : [] }));
    await page.keyboard.up('ArrowLeft');
    check(afterBlur.paused, 'the window losing focus pauses');
    await page.evaluate(() => window.kb.resume());
    await clear(page);
    await page.waitForTimeout(250);
    check(!(await heldSeen(page, 'left')), 'after focus loss nothing stays held (no stuck key)');

    await page.screenshot({ path: join(SHOTS, 'keyboard-in01.png') });
    check(state.foreign.length === 0, `no request left the origin (${state.foreign.join(', ') || 'none'})`);
    check(state.errors.length === 0, `no page error (${state.errors.slice(0, 2).join(' | ') || 'none'})`);
    await page.evaluate(() => window.kb.session()?.destroy());
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nIN-01 keyboard: all checks passed');
