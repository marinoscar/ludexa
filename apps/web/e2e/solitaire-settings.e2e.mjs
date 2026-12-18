#!/usr/bin/env node
// Solitaire settings (#26), end to end, in a real headful Chromium (never headless:
// AGENTS.md), against the Vite dev server running the whole app (library, game page,
// play page, profiles) on a 360 x 740 touch phone:
//
//   npm run e2e:solitaire-settings --workspace=web     # = xvfb-run -a node e2e/solitaire-settings.e2e.mjs
//   BASE_URL=http://localhost:5173 SHOTS_DIR=/tmp/shots node e2e/solitaire-settings.e2e.mjs
//
// Needs Playwright with Chromium on the require path (`NODE_PATH=<dir>/node_modules`).
//
// What it proves, with every request off the dev server (and to /api) refused AND
// counted (the count must be 0: settings are local, nothing is fetched):
//  1. The settings sheet on the game's page fits 360 px (no horizontal overflow, every
//     control inside the screen and at least 48 px tall) and is used with the keyboard
//     only: Tab between groups, arrows inside a radio group, Space on a switch, Esc to
//     close with focus back on the button that opened it.
//  2. The library's Play then opens what was chosen: Draw 3, Vegas (−52 points), no
//     timer, no Hint button, the Ocean table, the left-handed top row.
//  3. A relaunch (reload) keeps the settings and resumes the same game.
//  4. In a game, choosing Draw 1 changes nothing on the table (same stock, same moves,
//     still Draw 3 after a reload) until the player taps "Play Draw 1 now".
//  5. A second profile has its own settings (the defaults); the first keeps its own.
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/solitaire-settings/).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, PLAYER_A, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5315);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'solitaire-settings'));
mkdirSync(SHOTS, { recursive: true });

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
  process.exit(2);
}

const PHONE = { width: 360, height: 740 };
const OCEAN = 'rgb(22, 71, 106)';
const FELT = 'rgb(15, 91, 74)';

const failures = [];
const results = {};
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

/** The sheet's fit at this width: overflow, controls outside the screen, short targets. */
const sheetFit = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('[data-settings-sheet]');
    const r = sheet.getBoundingClientRect();
    const controls = [...sheet.querySelectorAll('label, button')].map((el) => {
      const b = el.getBoundingClientRect();
      return { text: el.textContent.trim().slice(0, 24), left: b.left, right: b.right, height: b.height };
    });
    return {
      sheet: { left: r.left, right: r.right, width: r.width },
      overflowX: sheet.scrollWidth > sheet.clientWidth + 1,
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      outside: controls.filter((c) => c.left < -0.5 || c.right > window.innerWidth + 0.5).map((c) => c.text),
      short: controls.filter((c) => c.height < 47.5).map((c) => `${c.text} (${c.height})`),
    };
  });

/** The label text of the focused control (a switch's note follows its name). */
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const label = el?.closest('label');
    return { tag: el?.tagName ?? '', type: el?.getAttribute('type') ?? '', name: el?.getAttribute('name') ?? '', label: (label?.textContent ?? el?.textContent ?? '').trim(), checked: el?.checked ?? null };
  });

/** Tab forward until the focused control's label starts with `text` (keyboard only). */
async function tabTo(page, text, max = 60) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const f = await focused(page);
    if (f.label.startsWith(text)) return f;
  }
  throw new Error(`Tab never reached "${text}"`);
}

const checkedIn = (page, name) => page.evaluate((n) => document.querySelector(`[data-settings-sheet] input[name="${n}"]:checked`)?.closest('label')?.textContent?.trim() ?? null, name);
const tableFacts = (page) =>
  page.evaluate(() => {
    const x = (id) => document.querySelector(`[data-pile="${id}"]`)?.getBoundingClientRect().left ?? null;
    const stat = (id) => document.querySelector(`[data-stat="${id}"]`)?.textContent ?? null;
    return {
      header: document.querySelector('header')?.textContent ?? '',
      background: getComputedStyle(document.querySelector('[data-solitaire]')).backgroundColor,
      score: stat('score'),
      time: stat('time'),
      moves: stat('moves'),
      hint: [...document.querySelectorAll('[data-solitaire] button')].some((b) => b.textContent.trim() === 'Hint'),
      stock: Number(/(\d+) cards?/.exec(document.querySelector('[data-pile="stock"]')?.getAttribute('aria-label') ?? '')?.[1] ?? 0),
      stockX: x('stock'),
      foundationX: x('F0'),
      search: location.search,
    };
  });

async function waitTable(page) {
  await page.waitForSelector('[data-board] [data-pile="T6"] [data-card]', { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

async function run(browser, base) {
  const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 1, hasTouch: true, isMobile: false });
  await signInDevice(context, base, PLAYER_A, { profiles: ['Player B'] });
  const origin = new URL(base).origin;
  const offsite = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith('/api')) {
      // The shell's own background sync (backup, server game packs) is aborted too, and not counted.
      if (!isBackupSync(route.request().url())) offsite.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();

  // 1. The game's page: open the sheet with the keyboard, change settings without a pointer.
  await page.goto(`${base}/games/solitaire`);
  const open = page.getByRole('button', { name: 'Solitaire settings' });
  await open.waitFor({ timeout: 30000 });
  await open.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-settings-sheet="page"]');
  await page.evaluate(() => document.fonts.ready);
  const f0 = await focused(page);
  check(f0.tag === 'BUTTON' && f0.label === 'Close', `sheet opens with focus on Close (${JSON.stringify(f0)})`);
  const fit = await sheetFit(page);
  results.fit = fit;
  check(!fit.overflowX && !fit.pageOverflowX, `sheet: no horizontal overflow at 360 px (${JSON.stringify(fit.sheet)})`);
  check(fit.outside.length === 0, `sheet: every control inside the screen (${fit.outside.join(', ')})`);
  check(fit.short.length === 0, `sheet: every control at least 48 px tall (${fit.short.join(', ')})`);
  await page.screenshot({ path: join(SHOTS, 'sheet-360-top.png') });

  let f = await tabTo(page, 'Draw 1');
  check(f.type === 'radio' && f.checked === true, 'Tab reaches the Draw group on its checked choice (Draw 1)');
  await page.keyboard.press('ArrowRight');
  check((await checkedIn(page, 'solitaire-draw')) === 'Draw 3', 'ArrowRight selects Draw 3');
  f = await tabTo(page, 'Standard');
  await page.keyboard.press('ArrowRight');
  check((await checkedIn(page, 'solitaire-scoring')) === 'Vegas', 'ArrowRight selects Vegas scoring');
  f = await tabTo(page, 'Show timer');
  await page.keyboard.press('Space');
  check((await focused(page)).checked === false, 'Space switches the timer off');
  f = await tabTo(page, 'Hints');
  await page.keyboard.press('Space');
  check((await focused(page)).checked === false, 'Space switches hints off');
  f = await tabTo(page, 'Felt');
  await page.keyboard.press('ArrowRight');
  check((await checkedIn(page, 'solitaire-table')) === 'Ocean blue', 'ArrowRight picks the Ocean blue table');
  f = await tabTo(page, 'Left-handed layout');
  await page.keyboard.press('Space');
  check((await focused(page)).checked === true, 'Space switches the left-handed layout on');
  await page.screenshot({ path: join(SHOTS, 'sheet-360-keyboard.png') });
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  check(ring !== 'none', `the focused control shows a focus ring (${ring})`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-settings-sheet]', { state: 'detached' });
  const back = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check(back === 'Solitaire settings', `Esc closes the sheet and focus returns to its button (${back})`);

  // 2. The library's Play opens what was chosen.
  await page.goto(`${base}/`);
  await page.getByRole('link', { name: 'Play Solitaire' }).tap();
  await waitTable(page);
  let t = await tableFacts(page);
  results.chosen = t;
  check(t.header.includes('Draw 3'), `Play opens Draw 3 (${t.header})`);
  check(t.score === 'Score−52 points', `the new game scores Vegas (${t.score})`);
  check(t.time === null, 'the timer is hidden');
  check(!t.hint, 'the Hint button is hidden');
  check(t.background === OCEAN, `the table is Ocean blue (${t.background})`);
  check(t.stockX > t.foundationX, 'left-handed: the stock is right of the foundations');
  await page.screenshot({ path: join(SHOTS, 'play-chosen.png') });

  // A move, so the game has something to keep.
  await page.locator('[data-pile="stock"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-stat="moves"]')?.textContent === 'Moves1');
  t = await tableFacts(page);

  // 3. A relaunch keeps the settings and resumes the same game.
  await page.reload();
  await waitTable(page);
  const relaunched = await tableFacts(page);
  check(relaunched.moves === 'Moves1' && relaunched.stock === t.stock, `relaunch resumes the game (${relaunched.moves}, stock ${relaunched.stock})`);
  check(relaunched.background === OCEAN && !relaunched.hint && relaunched.time === null && relaunched.header.includes('Draw 3'), 'relaunch keeps the settings');

  // 4. Draw 1 in the game's menu changes nothing until the player starts it.
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.waitForSelector('[data-settings-sheet="table"]');
  const inGame = await sheetFit(page);
  check(!inGame.overflowX && inGame.outside.length === 0, 'in-game sheet fits 360 px');
  await page.getByLabel('Draw 1', { exact: true }).tap();
  const note = await page.locator('[data-settings-sheet] [role="status"]').textContent();
  check(/applies to your next game/.test(note ?? ''), `the sheet says Draw 1 applies to the next game (${note})`);
  await page.screenshot({ path: join(SHOTS, 'in-game-pending.png') });
  const during = await tableFacts(page);
  check(during.moves === 'Moves1' && during.stock === t.stock, 'the game in progress is unchanged');
  await page.keyboard.press('Escape');
  await page.reload();
  await waitTable(page);
  const kept = await tableFacts(page);
  check(kept.header.includes('Draw 3') && kept.moves === 'Moves1', `after a reload it is still the Draw 3 game (${kept.header}, ${kept.moves})`);
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByRole('button', { name: 'Play Draw 1 now' }).tap();
  await page.waitForURL(/mode=draw-1/);
  await waitTable(page);
  const started = await tableFacts(page);
  check(started.header.includes('Draw 1') && started.moves === 'Moves0' && started.stock === 24, `Play Draw 1 now deals a Draw 1 game (${started.header}, ${started.moves})`);

  // 5. A second profile of the player (#138) has its own settings.
  await page.goto(`${base}/profiles`);
  const firstName = (await page.locator('[aria-current="true"] h2').textContent())?.trim();
  await page.getByRole('button', { name: 'Switch to Player B' }).tap();
  await page.waitForFunction(() => document.querySelector('[aria-current="true"] h2')?.textContent?.trim() === 'Player B');
  await page.getByRole('button', { name: `Switch to ${firstName}` }).waitFor();
  await page.goto(`${base}/play/solitaire`);
  await waitTable(page);
  const b = await tableFacts(page);
  results.playerB = b;
  check(b.header.includes('Draw 1') && b.score === 'Score0' && b.hint && b.time !== null && b.background === FELT && b.stockX < b.foundationX, `Player B plays with the defaults (${b.header}, ${b.score}, ${b.background})`);
  await page.goto(`${base}/profiles`);
  await page.getByRole('button', { name: `Switch to ${firstName}` }).tap();
  await page.waitForFunction((n) => document.querySelector('[aria-current="true"] h2')?.textContent?.trim() === n, firstName);
  await page.goto(`${base}/games/solitaire`);
  await page.getByRole('button', { name: 'Solitaire settings' }).tap();
  await page.waitForSelector('[data-settings-sheet="page"]');
  const a = { draw: await checkedIn(page, 'solitaire-draw'), table: await checkedIn(page, 'solitaire-table') };
  check(a.draw === 'Draw 1' && a.table === 'Ocean blue', `${firstName} keeps their own settings (${JSON.stringify(a)})`);

  check(offsite.length === 0, `no request off the dev server (${offsite.length}: ${offsite.slice(0, 3).join(', ')})`);
  results.offsite = offsite.length;
  await context.close();
}

const { base, stop } = await startServer();
const browser = await chromium.launch({ headless: false });
try {
  await run(browser, base);
} catch (e) {
  check(false, `run stopped: ${e.message}`);
} finally {
  await browser.close();
  stop();
}

writeFileSync(join(SHOTS, 'results.json'), JSON.stringify({ failures, ...results }, null, 2));
console.log(failures.length === 0 ? '\nAll Solitaire settings checks passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
