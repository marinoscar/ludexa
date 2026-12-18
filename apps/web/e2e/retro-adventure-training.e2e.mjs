#!/usr/bin/env node
// Retro Adventure's training room, Help, sound text cues and the Back bridge (#95), end to
// end, in a real headful Chromium (never headless: AGENTS.md), against the Vite dev server:
//
//   npm run e2e:retro-adventure-training --workspace=web   # = xvfb-run -a node e2e/retro-adventure-training.e2e.mjs
//
// Every request off the dev server (and to /api) is refused and counted; the count must be 0.
// What it proves (on the cleared fixture pack only):
//  1. The Training mode opens the training room with its lessons under the picture, untimed.
//  2. Sound text cues: switched on in the pause menu, the floor button's click shows as text.
//  3. Each lesson is ticked when the hero does the move (run, careful step, crouch, jump up,
//     running jump), the next one is named with the player's keys, and the ticks are kept for
//     the profile across a reload.
//  4. Help in the pause menu shows the keyboard diagram and the game's limits; play stays paused.
//  5. Back (window.ludexaBack, as the Android app calls it) pauses play, then closes the menu.
//  6. The game's page offers a new Training game; the settings sheet has How to play.
//  7. Screenshots of the training room and Help at compact, landscape and desktop sizes.
// Screenshots go to SHOTS_DIR (default e2e/results/retro-adventure-training/).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5320);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'retro-adventure-training'));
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
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e.stack ?? e)));
  return { ctx, p };
}

const stageOf = (p) => p.locator('[data-adventure-stage]');
async function openGame(p, mode = 'training') {
  await p.goto(`${server.base}/play/retro-adventure?mode=${mode}`);
  await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
  await p.waitForFunction(() => (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '', null, { timeout: 30000 });
}
async function pause(p) {
  await stageOf(p).focus();
  await p.keyboard.press('Escape');
  await p.locator('[data-pause-menu]').waitFor({ timeout: 5000 });
}
const menuButton = (p, name) => p.locator('[data-pause-menu]').getByRole('button', { name, exact: true });
const lessonDone = (p, id) => p.locator(`[data-lesson="${id}"]`).getAttribute('data-done').then((v) => v === 'true');
async function waitLesson(p, id, ms = 6000) {
  return p.waitForFunction((l) => document.querySelector(`[data-lesson="${l}"]`)?.getAttribute('data-done') === 'true', id, { timeout: ms }).then(
    () => true,
    () => false,
  );
}
const settle = (p) => p.waitForTimeout(900);

try {
  const { ctx, p } = await newPage({ viewport: { width: 1280, height: 800 } });
  await openGame(p);
  // 1. The room and its lessons.
  await p.locator('[data-training]').waitFor({ timeout: 10000 });
  check((await p.locator('[data-lesson]').count()) === 7, 'the training room lists its seven lessons');
  check((await p.locator('[data-lesson-next]').getAttribute('data-lesson-next')) === 'run', 'the first lesson is Run');
  check(/Hold .+ or .+\./.test((await p.locator('[data-lesson-next]').textContent()) ?? ''), `and it names the player's keys (${await p.locator('[data-lesson-next]').textContent()})`);
  await p.waitForFunction(() => /played$/.test(document.querySelector('[data-hud]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => undefined);
  check(/played$/.test((await p.locator('[data-hud]').textContent()) ?? ''), `training is untimed (${await p.locator('[data-hud]').textContent()})`);
  await p.screenshot({ path: join(SHOTS, 'desktop-training.png') });

  // 2. Sound text cues on, then the floor button on the way to the door.
  await pause(p);
  await menuButton(p, 'Sound and display').click();
  await p.getByRole('checkbox', { name: 'Show important sounds as text' }).check();
  await menuButton(p, 'Resume').click();
  await stageOf(p).focus();
  // 3. Run (over the floor button).
  await p.keyboard.down('ArrowRight');
  const cue = await p
    .waitForFunction(() => (document.querySelector('[data-sound-cue]')?.textContent ?? '') !== '', null, { timeout: 6000 })
    .then(() => p.locator('[data-sound-cue]').textContent(), () => null);
  await p.keyboard.up('ArrowRight');
  check(cue !== null, `a sound shows as text while cues are on (${cue})`);
  check(await waitLesson(p, 'run'), 'running ticks Run');
  await settle(p);
  check((await p.locator('[data-lesson-next]').getAttribute('data-lesson-next')) === 'step', 'and the next lesson is the careful step');
  // Careful step: hold Action (Shift) and press left (back toward the room's start).
  await p.keyboard.down('Shift');
  await p.keyboard.press('ArrowLeft');
  await p.waitForTimeout(700);
  await p.keyboard.press('ArrowLeft');
  await p.waitForTimeout(700);
  await p.keyboard.up('Shift');
  check(await waitLesson(p, 'step'), 'a careful step ticks Careful step');
  await settle(p);
  // Crouch.
  await p.keyboard.down('ArrowDown');
  await p.waitForTimeout(700);
  await p.keyboard.up('ArrowDown');
  check(await waitLesson(p, 'crouch'), 'crouching ticks Crouch');
  await settle(p);
  // Jump up.
  await p.keyboard.press('ArrowUp');
  check(await waitLesson(p, 'jumpup'), 'jumping up ticks Jump up');
  await settle(p);
  // Running jump: run left (away from the door), then up.
  await p.keyboard.down('ArrowLeft');
  await p.waitForTimeout(700);
  await p.keyboard.down('ArrowUp');
  await p.waitForTimeout(300);
  await p.keyboard.up('ArrowUp');
  await p.keyboard.up('ArrowLeft');
  check(await waitLesson(p, 'runjump'), 'a running jump ticks Running jump');
  await settle(p);
  const next = await p.locator('[data-lesson-next]').getAttribute('data-lesson-next');
  check(next === 'done', `with every required lesson done, the room says so (${next}: ${await p.locator('[data-lesson-next]').textContent()})`);
  check(!(await lessonDone(p, 'sword')) && !(await lessonDone(p, 'climb')), 'the sword and the climb (no guard, no ledge here) are read only, not required');

  // The ticks are kept for the profile.
  await p.waitForTimeout(800);
  await p.reload();
  await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
  await p.locator('[data-training]').waitFor({ timeout: 20000 });
  check(await lessonDone(p, 'run') && await lessonDone(p, 'runjump'), 'the lessons done are still ticked after a reload');

  // 4. Help.
  await pause(p);
  await menuButton(p, 'Help').click();
  const diagram = p.locator('[data-controls-diagram]');
  check((await diagram.getAttribute('data-controls-diagram')) === 'keyboard', 'Help shows the keyboard diagram on a desktop');
  check((await p.locator('[data-controls-diagram] [data-move]').count()) === 9, 'with every move, the time and pause');
  check((await p.locator('[data-help-limits] li').count()) >= 3, 'and says the game’s limits');
  const clock = Number(await stageOf(p).getAttribute('data-clock-ms'));
  await p.waitForTimeout(1500);
  check(Number(await stageOf(p).getAttribute('data-clock-ms')) === clock && (await p.locator('[data-pause-menu]').count()) === 1, 'play stays paused while Help is open');
  await p.screenshot({ path: join(SHOTS, 'desktop-help.png') });
  await menuButton(p, 'Resume').click();
  await p.waitForTimeout(400);

  // 5. Back, as the Android app asks it.
  check((await p.evaluate(() => window.ludexaBack())) === true && (await p.locator('[data-pause-menu]').count()) === 1, 'Back pauses play instead of leaving');
  check((await p.evaluate(() => window.ludexaBack())) === true && (await p.locator('[data-pause-menu]').count()) === 0, 'a second Back closes the pause menu');
  check(new URL(p.url()).pathname === '/play/retro-adventure', 'and the game is still open');

  // 6. The game's page and the settings sheet.
  await p.goto(`${server.base}/games/retro-adventure`);
  await p.locator('main').getByRole('button', { name: /Training/ }).first().waitFor({ timeout: 20000 }).catch(() => undefined);
  check((await p.locator('main').getByRole('button', { name: /Training/ }).count()) > 0, 'the game’s page offers Training');
  await p.getByRole('button', { name: 'Retro Adventure settings' }).click();
  const sheet = p.getByRole('dialog', { name: 'Retro Adventure settings' });
  await sheet.waitFor({ timeout: 10000 });
  check((await sheet.getByRole('heading', { name: 'How to play' }).count()) === 1, 'the settings sheet has How to play');
  check((await p.evaluate(() => window.ludexaBack())) === false, 'outside a game nothing handles Back, so the page goes back');
  await ctx.close();

  // 7. Screenshots at other sizes.
  for (const [name, viewport, extra] of [
    ['compact', { width: 360, height: 740 }, { hasTouch: true, isMobile: true }],
    ['landscape', { width: 844, height: 390 }, { hasTouch: true, isMobile: true }],
  ]) {
    const { ctx: c2, p: p2 } = await newPage({ viewport, ...extra });
    await openGame(p2);
    await p2.locator('[data-training]').waitFor({ timeout: 10000 });
    await p2.waitForTimeout(500);
    await p2.screenshot({ path: join(SHOTS, `${name}-training.png`) });
    check((await p2.locator('[data-lesson-next]').textContent())?.includes('direction pad') === true, `${name}: the lesson names the touch controls (${await p2.locator('[data-lesson-next]').textContent()})`);
    await p2.evaluate(() => window.ludexaBack());
    await p2.locator('[data-pause-menu]').waitFor({ timeout: 5000 });
    await menuButton(p2, 'Help').click();
    check((await p2.locator('[data-controls-diagram]').getAttribute('data-controls-diagram')) === 'touch', `${name}: Help shows the touch diagram`);
    await p2.waitForTimeout(300);
    await p2.screenshot({ path: join(SHOTS, `${name}-help.png`) });
    console.log(`     ${name}: screenshots written`);
    await c2.close();
  }

  check(errors.length === 0, `no page error (${errors.join(' | ') || 'none'})`);
  const leaked = offsite.filter((url) => !isBackupSync(url));
  check(leaked.length === 0, `no request left the dev server, besides the app's backup sync (${leaked.join(', ') || 'none'})`);
} finally {
  await browser.close();
  server.stop();
}

if (failures.length > 0) {
  console.error(`\nRetro Adventure training e2e: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nRetro Adventure training e2e: all checks passed.');
