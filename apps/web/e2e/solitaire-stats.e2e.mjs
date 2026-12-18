#!/usr/bin/env node
// Solitaire statistics, streaks, bests and achievements (#27), end to end, in a real
// headful Chromium (never headless: AGENTS.md), against the Vite dev server running the
// whole app on a 360 x 740 touch phone:
//
//   npm run e2e:solitaire-stats --workspace=web     # = xvfb-run -a node e2e/solitaire-stats.e2e.mjs
//   PORT=5399 SHOTS_DIR=/tmp/shots node e2e/solitaire-stats.e2e.mjs
//   BASE_URL=http://localhost:5173 node e2e/solitaire-stats.e2e.mjs
//
// Needs Playwright with Chromium on the require path (`NODE_PATH=<dir>/node_modules`).
//
// What it proves, with every request off the dev server (and to /api) refused AND
// counted (the count must be 0: statistics are local, nothing is fetched):
//  1. With four earlier Draw 1 results (W L W W) in the app's own IndexedDB, the
//     library card shows the best score and the current streak.
//  2. Winning a saved endgame (Finish): the results screen flags the faster win and the
//     fewer moves, shows a 3-game streak and lists "Hat trick", the achievement this
//     game earned; the unlocks are stored once each, dated by the results.
//  3. The statistics page, reached from the game's page by the keyboard, fits 360 px
//     (no horizontal overflow, controls at least 48 px) and shows the hand-checked
//     numbers; the mode and profile filters work by the keyboard.
//  4. Reset statistics asks first (Esc cancels), then counts from zero; no result, save,
//     achievement or other profile's data is deleted. A relaunch keeps all of it.
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/solitaire-stats/).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(WEB, '..', '..');
const PORT = Number(process.env.PORT ?? 5316);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'solitaire-stats'));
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

/**
 * Seed the app's own store (the same IndexedDB the app opens, through its own modules):
 * Player 1's four Draw 1 results (W L W W) and a saved endgame one Finish from the win,
 * and Player B with one win. Invented data only.
 */
const seed = (page) =>
  page.evaluate(async (repo) => {
    const fs = (p) => `/@fs${repo}/${p}`;
    const { openAppStore } = await import('/src/services/appStore.ts');
    const { wrapState } = await import('/src/services/envelope.ts');
    const sol = await import(fs('games/solitaire/src/index.ts'));
    const { board } = await import(fs('games/solitaire/test/helpers/board.ts'));
    const { store, defaultProfile } = await openAppStore();
    const base = { won: true, outcome: 'won', cardsOnFoundations: 52, seed: 7, dealAlgorithm: 1, drawMode: 1, scoring: 'standard', timed: false, pass: 1, recycles: 0, moves: 100, moveScore: 500, hintsUsed: 1, undosUsed: 1, redosUsed: 0 };
    const lost = { won: false, outcome: 'lost', cardsOnFoundations: 9 };
    const record = (profileId, sessionId, day, seconds, over) => {
      const r = { ...base, ...over };
      return store.recordResult({ profileId, gameId: 'solitaire', sessionId, mode: r.drawMode === 3 ? 'draw-3' : 'draw-1', seed: r.seed, outcome: r.outcome, moves: r.moves, activeTimeMs: seconds * 1000, data: { gameVersion: '0.3.0', result: r }, finishedAt: new Date(Date.UTC(2026, 0, day, 12)).toISOString() });
    };
    const p1 = defaultProfile.id;
    await record(p1, 's1', 1, 125, { moves: 120, moveScore: 600, hintsUsed: 2, undosUsed: 3 });
    await record(p1, 's2', 2, 200, { ...lost, moves: 40, moveScore: 50 });
    await record(p1, 's3', 3, 400, { moves: 100, moveScore: 650, hintsUsed: 0, undosUsed: 1 });
    await record(p1, 's4', 4, 290, { moves: 110, moveScore: 580, hintsUsed: 0, undosUsed: 0 });
    const pB = await store.createProfile({ name: 'Player B' });
    await record(pB.id, 'b1', 3, 50, { drawMode: 3 });
    const ENDGAME = [
      'F0: AC 2C 3C',
      'F1: AD 2D 3D 4D',
      'F2: AH 2H',
      'F3: AS 2S 3S',
      'T0: KC QH JC 10H 9C 8H 7C 6H 5C 4H',
      'T1: KD QS JD 10S 9D 8S 7D 6S 5D 4S',
      'T2: KH QC JH 10C 9H 8C 7H 6C 5H 4C 3H',
      'T3: KS QD JS 10D 9S 8D 7S 6D 5S',
    ].join('\n');
    const game = { ...sol.gameFromBoard({ ...board(ENDGAME), seed: 4242 }), everActed: true, hintsUsed: 1, undosUsed: 2 };
    await store.createSession({
      profileId: p1,
      gameId: 'solitaire',
      saveSchemaVersion: sol.solitaireManifest.saveSchemaVersion,
      mode: 'draw-1',
      seed: 4242,
      state: wrapState(sol.serializeGame(game), { gameVersion: sol.solitaireManifest.version, activeMs: 95_000, startedAt: 0 }),
    });
    return { p1, pB: pB.id };
  }, REPO);

/** What the app's store holds now, for both profiles (read through the app's own modules). */
const stored = (page, ids) =>
  page.evaluate(async ({ p1, pB }) => {
    const { openAppStore } = await import('/src/services/appStore.ts');
    const { store } = await openAppStore();
    const unlocks = await store.listAchievements(p1, 'solitaire');
    return {
      results: (await store.listResults(p1, { gameId: 'solitaire' })).length,
      resultsB: (await store.listResults(pB, { gameId: 'solitaire' })).length,
      sessions: (await store.listSessions(p1)).sessions.length,
      unlocks: unlocks.map((u) => `${u.achievementId}@${u.unlockedAt.slice(0, 10)}`).sort(),
      resetAt: (await store.getSetting({ kind: 'game', profileId: p1, gameId: 'solitaire' }, 'stats.resetAt')) ?? null,
      resetAtB: (await store.getSetting({ kind: 'game', profileId: pB, gameId: 'solitaire' }, 'stats.resetAt')) ?? null,
    };
  }, ids);

/** The statistics page's figures, by id. */
const figures = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-figure]')].map((el) => [el.getAttribute('data-figure'), el.querySelector('dd')?.textContent ?? ''])));

/** Fit at this width: overflow, controls outside the screen, short targets. */
const pageFit = (page) =>
  page.evaluate(() => {
    const controls = [...document.querySelectorAll('main a, main button, main select')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const b = el.getBoundingClientRect();
        const target = el.tagName === 'SELECT' ? el.closest('.MuiInputBase-root')?.getBoundingClientRect() ?? b : b;
        return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 28), left: b.left, right: b.right, height: target.height };
      });
    const small = [...document.querySelectorAll('main *')]
      .filter((el) => el.childNodes.length > 0 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '') && el.getClientRects().length > 0)
      .map((el) => Number.parseFloat(getComputedStyle(el).fontSize))
      .filter((size) => size < 12);
    return {
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      outside: controls.filter((c) => c.left < -0.5 || c.right > window.innerWidth + 0.5).map((c) => c.text),
      short: controls.filter((c) => c.height < 47.5).map((c) => `${c.text} (${c.height})`),
      smallText: small.length,
    };
  });

/** Press Tab until the focused element matches `test` (keyboard only). */
async function tabUntil(page, test, label, max = 80) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(test)) return;
  }
  throw new Error(`Tab never reached ${label}`);
}

async function run(browser, base) {
  const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 1, hasTouch: true, isMobile: false });
  await signInDevice(context, base);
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

  // Seed the app's store after its first launch (the default profile exists).
  await page.goto(`${base}/`);
  await page.getByRole('link', { name: 'Play Solitaire' }).waitFor({ timeout: 30000 });
  const ids = await seed(page);

  // 1. The library card: best score and current streak of the next game's mode.
  await page.goto(`${base}/`);
  const line = page.locator('[data-game-id="solitaire"] [data-results-summary]');
  await line.waitFor({ timeout: 15000 });
  const cardLine = (await line.textContent())?.trim();
  check(cardLine === 'Draw 1 · Standard: best 650 · streak 2', `the library card shows best and streak (${cardLine})`);
  const libraryFit = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check(libraryFit, 'the library fits 360 px with the line');
  await page.screenshot({ path: join(SHOTS, 'library-card.png') });

  // 2. Win the saved endgame: results flag the bests and list the achievement earned.
  await page.goto(`${base}/play/solitaire?mode=draw-1`);
  await page.getByRole('button', { name: 'Finish' }).tap({ timeout: 30000 });
  await page.getByRole('button', { name: 'Skip' }).tap(); // the playback
  await page.getByRole('button', { name: 'Skip' }).tap(); // the celebration
  const dialog = page.getByRole('dialog', { name: 'You won' });
  await dialog.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-results] dt')].some((dt) => dt.textContent === 'Win streak'));
  const rows = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-results] dl[aria-label="This game"] dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])));
  results.resultsRows = rows;
  check(/^1:35 · new best \(was 2:05\)$/.test(rows.Time ?? ''), `the faster win is flagged (${rows.Time})`);
  check(/· new best \(was 100\)$/.test(rows.Moves ?? ''), `the fewer moves are flagged (${rows.Moves})`);
  check(rows['Win streak'] === '3 games', `the streak counts this win (${rows['Win streak']})`);
  const earned = await page.evaluate(() => [...document.querySelectorAll('[data-results] [aria-label="Achievements earned"] li')].map((li) => li.textContent));
  check(JSON.stringify(earned) === JSON.stringify(['Hat trick']), `the results list the achievement this game earned (${earned.join(', ')})`);
  const resultsFit = await page.evaluate(() => {
    const d = document.querySelector('[data-results]');
    return d.scrollWidth <= d.clientWidth + 1;
  });
  check(resultsFit, 'the results screen fits 360 px');
  await page.screenshot({ path: join(SHOTS, 'results.png') });
  const today = new Date().toISOString().slice(0, 10);
  let s = await stored(page, ids);
  for (let i = 0; i < 20 && !s.unlocks.some((u) => u.startsWith('streak-3@')); i += 1) {
    await page.waitForTimeout(200);
    s = await stored(page, ids);
  }
  results.afterWin = s;
  check(
    JSON.stringify(s.unlocks) === JSON.stringify(['first-win@2026-01-01', 'no-hint-win@2026-01-03', 'no-undo-win@2026-01-04', 'quick-win@2026-01-01', `streak-3@${today}`]),
    `each earned achievement is stored once with its date (${s.unlocks.join(', ')})`,
  );
  await dialog.getByRole('button', { name: 'Back to library' }).tap();
  await line.waitFor();
  const after = (await line.textContent())?.trim();
  check(/^Draw 1 · Standard: best \d+ · streak 3$/.test(after ?? ''), `the card follows the win (${after})`);

  // 3. The statistics page, from the game's page, by the keyboard.
  await page.goto(`${base}/games/solitaire`);
  await page.getByRole('link', { name: 'Solitaire statistics' }).waitFor();
  await tabUntil(page, () => document.activeElement?.textContent?.trim() === 'Solitaire statistics', 'the statistics link');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/stats\/solitaire/);
  await page.waitForSelector('[data-stats-group="all"] [data-figure="played"]');
  await page.evaluate(() => document.fonts.ready);
  let f = await figures(page);
  results.combined = f;
  check(f.played === '5' && f.won === '4' && f.lost === '1' && f['win-rate'] === '80%', `combined: 5 played, 4 won, 80% (${JSON.stringify(f)})`);
  check(f['current-streak'] === '3' && f['best-streak'] === '3' && f['fastest-win'] === '1:35', `combined: streak 3, best 3, fastest 1:35`);
  const fit = await pageFit(page);
  results.fit = fit;
  check(!fit.pageOverflowX, 'statistics: no horizontal overflow at 360 px');
  check(fit.outside.length === 0, `statistics: every control inside the screen (${fit.outside.join(', ')})`);
  check(fit.short.length === 0, `statistics: every control at least 48 px tall (${fit.short.join(', ')})`);
  check(fit.smallText === 0, `statistics: no text under 12 px (${fit.smallText})`);
  await page.screenshot({ path: join(SHOTS, 'stats-360.png'), fullPage: true });

  // Mode filter by the keyboard: focus the select, ArrowDown to Draw 1 · Standard.
  await tabUntil(page, () => document.activeElement?.getAttribute('data-filter') === 'mode', 'the mode filter');
  await page.keyboard.press('ArrowDown');
  await page.waitForSelector('[data-stats-group="draw-1/standard"]');
  f = await figures(page);
  results.draw1 = f;
  check(f.played === '5' && f['best-score'] !== undefined && f['win-rate'] === '80%', `Draw 1 · Standard by the keyboard (best ${f['best-score']})`);
  // The focused field draws a 2 px outline (MUI's focused notched outline, or a focus ring).
  const ring = await page.evaluate(() => {
    const el = document.activeElement;
    const root = el.closest('.MuiInputBase-root');
    const notch = root?.querySelector('fieldset');
    return {
      focused: root?.classList.contains('Mui-focused') ?? false,
      border: notch ? getComputedStyle(notch).borderTopWidth : '',
      outline: getComputedStyle(el).outlineStyle,
    };
  });
  check(ring.focused && (ring.border === '2px' || ring.outline !== 'none'), `the focused filter is visible (${JSON.stringify(ring)})`);
  const hat = await page.evaluate(() => document.querySelector('[data-achievement="streak-3"]')?.getAttribute('data-earned'));
  check(hat === 'true', 'the statistics page lists Hat trick as earned');

  // Profile filter by the keyboard.
  await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  await page.keyboard.up('Shift');
  const onProfile = await page.evaluate(() => document.activeElement?.getAttribute('data-filter'));
  check(onProfile === 'profile', `Shift+Tab reaches the profile filter (${onProfile})`);
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => /Player B/.test(document.querySelector('#achievements-heading + p')?.textContent ?? ''));
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowUp'); // back to All modes for Player B
  await page.waitForSelector('[data-stats-group="all"]');
  f = await figures(page);
  check(f.played === '1' && f.won === '1', `Player B's own numbers (${f.played} played, ${f.won} won)`);
  await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  await page.keyboard.up('Shift');
  await page.keyboard.press('ArrowUp'); // back to Player 1
  await page.waitForFunction(() => /Player 1/.test(document.querySelector('#achievements-heading + p')?.textContent ?? ''));

  // 4. Reset: asks first (Esc cancels), then counts from zero and deletes nothing.
  await tabUntil(page, () => document.activeElement?.textContent?.trim() === 'Reset statistics', 'Reset statistics');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Reset Solitaire statistics for Player 1?' }).waitFor();
  const onCancel = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check(onCancel === 'Cancel', `the confirmation opens on Cancel (${onCancel})`);
  await page.screenshot({ path: join(SHOTS, 'reset-confirm.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  check((await figures(page)).played === '5', 'Esc cancels: nothing reset');
  await page.getByRole('button', { name: 'Reset statistics' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // Reset
  await page.getByText('Statistics reset for Player 1.').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-figure="played"] dd')?.textContent === '0');
  s = await stored(page, ids);
  results.afterReset = s;
  check(s.results === 5 && s.resultsB === 1, `no result deleted (${s.results} and Player B's ${s.resultsB})`);
  check(s.sessions >= 1, `the saves are kept (${s.sessions})`);
  check(s.unlocks.length === 5, `the achievements are kept (${s.unlocks.length})`);
  check(typeof s.resetAt === 'number' && s.resetAtB === null, 'only Player 1 is reset');
  check((await page.locator('[data-achievement][data-earned="true"]').count()) === 5, 'the page still shows 5 earned achievements');
  await page.screenshot({ path: join(SHOTS, 'stats-reset.png'), fullPage: true });

  // A relaunch keeps the reset, the results and the achievements.
  await page.reload();
  await page.waitForSelector('[data-figure="played"]');
  f = await figures(page);
  check(f.played === '0', `after a relaunch the statistics stay reset (${f.played})`);
  check((await page.locator('[data-achievement][data-earned="true"]').count()) === 5, 'after a relaunch the achievements are still earned');
  await page.goto(`${base}/`);
  await page.getByRole('link', { name: 'Play Solitaire' }).waitFor();
  await page.waitForTimeout(500);
  check((await page.locator('[data-game-id="solitaire"] [data-results-summary]').count()) === 0, 'the card has no line after the reset');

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
console.log(failures.length === 0 ? '\nAll Solitaire statistics checks passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
