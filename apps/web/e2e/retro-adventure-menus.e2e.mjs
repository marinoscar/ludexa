#!/usr/bin/env node
// Retro Adventure's menus (#93), end to end, in a real headful Chromium (never headless:
// AGENTS.md), against the Vite dev server:
//
//   npm run e2e:retro-adventure-menus --workspace=web   # = xvfb-run -a node e2e/retro-adventure-menus.e2e.mjs
//
// Every request off the dev server (and to /api) is refused and counted; the count must be 0.
// What it proves:
//  1. The level and time line shows the level and the Classic time left.
//  2. Restart level asks first; "Keep playing" changes nothing; "Restart level" puts the hero
//     back where the level started and the campaign clock goes on (never refilled).
//  2b. Add 15 minutes (#205): asks first and says Time to spare is lost; "Not now" changes
//     nothing; "Add 15 minutes" raises the Classic time left by 15 minutes and the menu stays.
//  3. Sound and display: the retro screen lines and the level and time line follow their
//     switches, and reduced flashing is stored for the profile (the settings sheet reads it).
//  4. The header's New game asks in the campaign's words; "Keep playing" keeps the campaign.
//  5. The pause menu's New campaign asks first, then starts a new campaign (time from zero).
//  6. The game's page: New game on a mode with a saved campaign asks first; "Keep it" keeps
//     it, "New game" opens a new one.
//  7. The keyboard alone: a question takes focus on its safe answer, Esc answers no and
//     gives focus back, a second Esc resumes.
//  8. Screenshots of the pause menu, the settings sheet and the game's page with its question,
//     at compact (360 × 740), landscape (844 × 390) and desktop (1280 × 800) sizes.
// Screenshots go to SHOTS_DIR (default e2e/results/retro-adventure-menus/).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5318);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'retro-adventure-menus'));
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
const clockOf = async (p) => Number((await stageOf(p).getAttribute('data-clock-ms')) ?? 0);
const heroOf = async (p) => JSON.parse((await stageOf(p).getAttribute('data-hero')) || '{}');
async function openGame(p, mode = 'classic') {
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

try {
  // Desktop: the flows.
  {
    const { ctx, p } = await newPage({ viewport: { width: 1280, height: 800 } });
    await openGame(p);
    const hud = p.locator('[data-hud]');
    await p.waitForFunction(() => /^Level 1 · \d+:\d\d left$/.test(document.querySelector('[data-hud]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => undefined);
    check(/^Level 1 · \d+:\d\d left$/.test((await hud.textContent()) ?? ''), `the level and time line shows the Classic time left (${await hud.textContent()})`);

    // 2. Restart level.
    const start = await heroOf(p);
    await stageOf(p).focus();
    await p.keyboard.down('ArrowRight');
    await p.waitForTimeout(2000);
    await p.keyboard.up('ArrowRight');
    await p.waitForTimeout(400);
    const moved = await heroOf(p);
    check(moved.x !== start.x || moved.room !== start.room, `the hero ran from where the level started (${JSON.stringify(start)} → ${JSON.stringify(moved)})`);
    await pause(p);
    const clockPaused = await clockOf(p);
    await menuButton(p, 'Restart level').click();
    const question = p.locator('[data-pause-question="restart"]');
    check(await question.isVisible(), 'Restart level asks first');
    check(/campaign clock keeps the time you have played/.test((await question.textContent()) ?? ''), 'and says the campaign clock goes on');
    check((await p.evaluate(() => document.activeElement?.textContent)) === 'Keep playing', 'the safe answer, Keep playing, has focus');
    await p.screenshot({ path: join(SHOTS, 'desktop-restart-question.png') });
    await question.getByRole('button', { name: 'Keep playing' }).click();
    check(!(await question.isVisible()) && JSON.stringify(await heroOf(p)) === JSON.stringify(moved), 'Keep playing changes nothing');
    check((await p.evaluate(() => document.activeElement?.textContent)) === 'Restart level', 'and focus is back on Restart level');
    await menuButton(p, 'Restart level').click();
    await question.getByRole('button', { name: 'Restart level' }).click();
    const back = await p
      .waitForFunction((s) => {
        const h = JSON.parse(document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '{}');
        return h.room === s.room && h.x === s.x && h.level === s.level;
      }, start, { timeout: 15000 })
      .then(() => true, () => false);
    check(back, `Restart level puts the hero back where the level started (${JSON.stringify(await heroOf(p))})`);
    check((await p.locator('[data-pause-menu]').count()) === 0, 'and play goes on');
    await p.waitForTimeout(600);
    const clockAfter = await clockOf(p);
    check(clockAfter >= clockPaused, `the campaign clock is not refilled by a restart (${clockPaused} → ${clockAfter} ms)`);

    // 2b. Add 15 minutes (#205).
    // While paused the menu says the time left; while playing the level and time line does.
    const leftMs = async () => {
      const menu = p.locator('[data-pause-menu] [data-clock-line]');
      const text = (await menu.count()) ? await menu.textContent() : await hud.textContent();
      const m = /(?:(\d+):)?(\d+):(\d\d) left/.exec(text ?? '');
      return m ? ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 : Number.NaN;
    };
    await pause(p);
    await p.waitForTimeout(300);
    const beforeAdd = await leftMs();
    check(/^\d+:\d\d left on the clock\.$/.test((await p.locator('[data-clock-line]').textContent()) ?? ''), `the pause menu says the Classic time left (${await p.locator('[data-clock-line]').textContent()})`);
    await menuButton(p, 'Add 15 minutes').click();
    const timeQuestion = p.locator('[data-pause-question="time"]');
    check(await timeQuestion.isVisible(), 'Add 15 minutes asks first');
    check(/no longer for Time to spare/.test((await timeQuestion.textContent()) ?? ''), 'and says the run no longer counts for Time to spare');
    check((await p.evaluate(() => document.activeElement?.textContent)) === 'Not now', 'the safe answer, Not now, has focus');
    await p.screenshot({ path: join(SHOTS, 'desktop-add-time-question.png') });
    await timeQuestion.getByRole('button', { name: 'Not now' }).click();
    await p.waitForTimeout(300);
    check(Math.abs((await leftMs()) - beforeAdd) < 1500, `Not now changes nothing (${beforeAdd} → ${await leftMs()} ms left)`);
    await menuButton(p, 'Add 15 minutes').click();
    await timeQuestion.getByRole('button', { name: 'Add 15 minutes' }).click();
    await p.waitForTimeout(300);
    const afterAdd = await leftMs();
    check(afterAdd - beforeAdd > 15 * 60_000 - 1500 && afterAdd - beforeAdd < 15 * 60_000 + 1500, `Add 15 minutes adds 15 minutes to the time left (${beforeAdd} → ${afterAdd} ms)`);
    check((await p.locator('[data-pause-menu]').count()) === 1 && (await p.evaluate(() => document.activeElement?.textContent)) === 'Resume', 'the game stays paused, with focus on Resume');
    await menuButton(p, 'Resume').click();
    await p.waitForTimeout(1500);
    const playing = await leftMs();
    check(playing <= afterAdd && playing > 70 * 60_000, `the extended countdown runs on under the picture (${playing} ms left)`);

    // 3. Sound and display.
    await pause(p);
    await menuButton(p, 'Sound and display').click();
    const sound = p.locator('[data-pause-menu] [data-sound-display-settings]');
    check(await sound.isVisible(), 'the pause menu opens Sound and display');
    await sound.getByRole('checkbox', { name: 'Retro screen lines (optional look)' }).check();
    check((await p.locator('[data-retro-screen]').count()) === 1, 'the retro screen lines show over the picture');
    await sound.getByRole('checkbox', { name: 'Reduce flashing' }).check();
    await sound.getByRole('slider', { name: 'Music volume' }).fill('30');
    await p.screenshot({ path: join(SHOTS, 'desktop-pause-sound.png') });
    await sound.getByRole('checkbox', { name: 'Show the level and time under the picture' }).uncheck();
    await menuButton(p, 'Resume').click();
    await p.waitForTimeout(300);
    check(!(await hud.isVisible()), 'the level and time line can be switched off');

    // 4. The header's New game asks in the campaign's words.
    await p.waitForTimeout(3000);
    const before = await clockOf(p);
    await p.getByRole('button', { name: 'New game', exact: true }).click();
    const dialog = p.getByRole('dialog', { name: /Start a new campaign\?/ });
    check(await dialog.waitFor({ timeout: 5000 }).then(() => true, () => false), 'the header’s New game asks first');
    check(/Your Classic campaign on level 1 \(\d+:\d\d played\) ends and is not kept/.test((await dialog.textContent()) ?? ''), `in the campaign’s words (${(await dialog.locator('h2').textContent())?.trim()})`);
    await dialog.getByRole('button', { name: 'Keep playing' }).click();
    await p.waitForTimeout(1500);
    check((await clockOf(p)) >= before, 'Keep playing keeps the campaign and its time');

    // 5. The pause menu's New campaign.
    await pause(p);
    const kept = await clockOf(p);
    await menuButton(p, 'New campaign').click();
    const newQuestion = p.locator('[data-pause-question="new"]');
    check(/Classic campaign on level 1/.test((await newQuestion.textContent()) ?? ''), 'New campaign asks first, naming the campaign that would end');
    await newQuestion.getByRole('button', { name: 'Start a new campaign' }).click();
    await p.waitForFunction(() => !document.querySelector('[data-pause-menu]') && (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '', null, { timeout: 30000 });
    await p.waitForTimeout(800);
    const fresh = await clockOf(p);
    check(fresh < kept, `the new campaign starts its time from zero (${kept} → ${fresh} ms)`);

    // 3 (stored). The sheet on the game's page reads what the pause menu stored.
    await p.waitForTimeout(4000);
    await p.goto(`${server.base}/games/retro-adventure`);
    await p.getByRole('button', { name: 'Retro Adventure settings' }).click();
    const sheet = p.getByRole('dialog', { name: 'Retro Adventure settings' });
    await sheet.waitFor({ timeout: 10000 });
    check(await sheet.getByRole('checkbox', { name: 'Reduce flashing' }).isChecked(), 'reduced flashing is stored for the profile');
    check((await sheet.getByRole('slider', { name: 'Music volume' }).inputValue()) === '30', 'and so is the music volume');
    await sheet.getByRole('checkbox', { name: 'Show the level and time under the picture' }).check();
    await sheet.getByRole('button', { name: 'Close' }).click();

    // 6. The game's page: New game for a mode with a saved campaign.
    const row = p.locator('main').getByRole('button', { name: 'New game of Retro Adventure, Classic' });
    check(await row.waitFor({ timeout: 10000 }).then(() => true, () => false), 'the game’s page offers New game next to Resume for the saved campaign');
    await row.click();
    const replace = p.getByRole('dialog', { name: 'Start a new game of Classic?' });
    await replace.waitFor({ timeout: 5000 });
    check(/Your saved game \((?:Practice levels · )?Classic · Level 1 · \d+:\d\d · Resume from start of level\) ends/.test((await replace.textContent()) ?? ''), 'it asks first, naming the saved campaign');
    await p.waitForTimeout(500); // the dialog's fade-in
    await p.screenshot({ path: join(SHOTS, 'desktop-details-question.png') });
    await replace.getByRole('button', { name: 'Keep it' }).click();
    check(/\/games\/retro-adventure$/.test(p.url()), 'Keep it stays on the game’s page');
    await p.getByRole('link', { name: 'Resume Retro Adventure, Classic' }).click();
    await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await p.waitForFunction(() => Number(document.querySelector('[data-adventure-stage]')?.getAttribute('data-clock-ms') ?? 0) > 0, null, { timeout: 30000 });
    const resumed = await clockOf(p);
    check(resumed >= 3500, `Resume goes on with the saved campaign (${resumed} ms)`);
    await p.goto(`${server.base}/games/retro-adventure`);
    await row.click();
    await replace.getByRole('button', { name: 'New game' }).click();
    await p.waitForURL((url) => url.pathname === '/play/retro-adventure' && !url.searchParams.has('new'), { timeout: 30000 });
    await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await p.waitForFunction(() => (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '', null, { timeout: 30000 });
    await p.waitForTimeout(800);
    const replaced = await clockOf(p);
    check(replaced < resumed, `New game opens a new campaign (${resumed} → ${replaced} ms) and drops the request from the address`);

    // 7. The keyboard alone in a question.
    await pause(p);
    await p.keyboard.press('Tab');
    let guard = 0;
    while ((await p.evaluate(() => document.activeElement?.textContent)) !== 'New campaign' && guard < 12) {
      await p.keyboard.press('Tab');
      guard += 1;
    }
    check(guard < 12, 'Tab reaches New campaign inside the menu');
    await p.keyboard.press('Enter');
    check((await p.evaluate(() => document.activeElement?.textContent)) === 'Keep this campaign', 'Enter opens the question with focus on Keep this campaign');
    await p.keyboard.press('Escape');
    check((await p.locator('[data-pause-question]').count()) === 0 && (await p.locator('[data-pause-menu]').count()) === 1, 'Esc answers no and keeps the menu open');
    check((await p.evaluate(() => document.activeElement?.textContent)) === 'New campaign', 'and focus is back on New campaign');
    await p.keyboard.press('Escape');
    check((await p.locator('[data-pause-menu]').count()) === 0, 'a second Esc resumes');
    await ctx.close();
  }

  // 8. Screenshots at compact, landscape and desktop sizes.
  for (const [name, options] of [
    ['compact', { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }],
    ['landscape', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }],
    ['desktop', { viewport: { width: 1280, height: 800 } }],
  ]) {
    const { ctx, p } = await newPage(options);
    await openGame(p);
    if (options.hasTouch) await p.getByRole('button', { name: 'Pause', exact: true }).tap();
    else await pause(p);
    await p.locator('[data-pause-menu]').waitFor({ timeout: 5000 });
    await menuButton(p, 'Sound and display').click();
    await p.screenshot({ path: join(SHOTS, `${name}-pause.png`), fullPage: true });
    const bounds = await p.locator('[data-pause-menu]').boundingBox();
    check(bounds !== null && bounds.width <= options.viewport.width + 1, `${name}: the pause menu fits the width of the screen`);
    await p.goto(`${server.base}/games/retro-adventure`);
    await p.getByRole('button', { name: 'Retro Adventure settings' }).click();
    await p.getByRole('dialog', { name: 'Retro Adventure settings' }).waitFor({ timeout: 10000 });
    await p.waitForTimeout(500);
    await p.screenshot({ path: join(SHOTS, `${name}-settings.png`) });
    await p.getByRole('dialog', { name: 'Retro Adventure settings' }).getByRole('button', { name: 'Close' }).click();
    await p.locator('main').getByRole('button', { name: 'New game of Retro Adventure, Classic' }).click();
    await p.getByRole('dialog', { name: 'Start a new game of Classic?' }).waitFor({ timeout: 5000 });
    await p.waitForTimeout(500);
    await p.screenshot({ path: join(SHOTS, `${name}-details-question.png`) });
    console.log(`     ${name}: screenshots written`);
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
  console.error(`\nRetro Adventure menus e2e: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nRetro Adventure menus e2e: all checks passed.');
