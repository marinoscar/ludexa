#!/usr/bin/env node
// Solitaire interactions and motion (#23), end to end, in a real headful Chromium (never
// headless: AGENTS.md), against the Vite dev server and its board harness
// (e2e/solitaire/harness.html, never built into the app):
//
//   npm run e2e:solitaire-play --workspace=web          # = xvfb-run -a node e2e/solitaire-play.e2e.mjs
//   BASE_URL=http://localhost:5173 SHOTS_DIR=/tmp/shots node e2e/solitaire-play.e2e.mjs
//
// Needs Playwright with Chromium on the require path (`NODE_PATH=<dir>/node_modules`).
//
// What it proves, with every request leaving the dev server refused AND counted (the
// count must be 0: no gameplay path uses the network):
//  1. On a phone (390 x 844, touch) and a desktop (1440 x 900, mouse):
//     - tap-to-move sends a card where the design record's 4.2 says; a card with no move
//       stays, shakes and is announced ("No move for ...");
//     - tapping the stock draws;
//     - a drag onto a legal pile moves the unit (legal piles outlined while dragging); a
//       drop on the felt returns the cards home;
//     - a long-press (touch) or right-click picks a unit up and a tap on a legal pile places it;
//     - a double-tap or double-click sends a card to its foundation (tap-to-move off), and
//       with tap-to-move on the second tap of a double-tap never moves a second card;
//     - Undo (button and Z) takes a move back; Hint rings a move and counts each hint shown;
//     - 40 fast taps during animations never lose or duplicate a card;
//     - every move is announced in the live region; the focused pile has a label.
//  2. With reduced motion (the OS setting, and the game's own switch), no card travels:
//     the only animations are opacity fades, and a moved card is at its new place at once.
//  3. A whole game (seed 2, draw 1: test/fixtures/winning-game.json) is won three times:
//     by taps only (touch taps and long-presses, phone), by drag only (mouse, desktop;
//     the stock is clicked, there is nothing to drag) and by the keyboard only (desktop).
//  4. Auto-finish, the win and the results screen (#24), at 360 x 640 and 390 x 844 (touch)
//     and 1440 x 900 (mouse), from the scripted win up to where Finish is offered: Finish
//     wins at once (every card's move is dispatched before anything moves: 52 cards on
//     the foundations), the cards travel one by one, a celebration that a tap skips, then
//     the results dialog, which fits the width (no horizontal scroll, 48 px buttons) and
//     reads its rows in order; New game, Restart this deal and Back to library reach the
//     host. Skipping the playback gives the same final game and score as watching it.
//     With reduced motion no card travels and there is no celebration.
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/solitaire-play/).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5313);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'solitaire-play'));
const WIN = JSON.parse(readFileSync(join(WEB, '..', '..', 'games', 'solitaire', 'test', 'fixtures', 'winning-game.json'), 'utf8'));
mkdirSync(SHOTS, { recursive: true });

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
  process.exit(2);
}

/** I5 (Table.tsx DOUBLE_TAP_MS). */
const DOUBLE_TAP_MS = 300;
const PHONE = { name: 'phone-390x844', viewport: { width: 390, height: 844 }, touch: true };
const DESKTOP = { name: 'desktop-1440x900', viewport: { width: 1440, height: 900 }, touch: false };
const SMALL = { name: 'phone-360x640', viewport: { width: 360, height: 640 }, touch: true };

const failures = [];
const results = { sizes: {}, games: {}, network: {} };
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

/** A context whose every request off the dev server (and to /api) is refused and counted. */
async function newContext(browser, size, base, extra = {}) {
  const context = await browser.newContext({ viewport: size.viewport, deviceScaleFactor: 1, hasTouch: size.touch, isMobile: false, ...extra });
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
  return { context, offsite };
}

async function openHarness(page, base, query) {
  await page.goto(`${base}/e2e/solitaire/harness.html?${query}`);
  await page.waitForSelector('[data-board] [data-pile="T6"] [data-card]', { timeout: 30000 });
  await page.waitForFunction(() => window.__solitaire?.game && window.__solitaire.tapAction);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
}

/** The game's facts, read in the page. */
const facts = (page) =>
  page.evaluate(() => {
    const g = window.__solitaire.game;
    const b = g.board;
    const codes = [...b.stock, ...b.waste, ...b.foundations.flat(), ...b.tableau.flat()].map((c) => `${c.rank}${c.suit}`);
    const dom = Object.fromEntries([...document.querySelectorAll('[data-pile]')].map((p) => [p.dataset.pile, p.querySelectorAll('[data-card]').length]));
    return {
      moves: g.history.length,
      hintsUsed: g.hintsUsed,
      cards: codes.length,
      unique: new Set(codes).size,
      onFoundations: b.foundations.flat().length,
      stock: b.stock.length,
      waste: b.waste.length,
      tableau: b.tableau.map((c) => c.length),
      domTableau: b.tableau.map((_, i) => dom[`T${i}`]),
      last: g.history.at(-1)?.action ?? null,
      announced: document.querySelector('[data-announce]')?.textContent?.replace(/\u200b/g, '') ?? '',
      status: document.querySelector('[data-solitaire] [role="status"]')?.textContent ?? '',
    };
  });

const waitMoves = (page, n, timeout = 3000) => page.waitForFunction((m) => window.__solitaire.game.history.length === m, n, { timeout });

/** Pure input rules, evaluated in the page on the current game. */
const tapActionOf = (page, pile, index) => page.evaluate(([p, i]) => window.__solitaire.tapAction(window.__solitaire.game.board, p, i), [pile, index]);

/**
 * The point to touch for card `index` of `pile` (its visible top strip), or the pile
 * itself, once the cards have stopped moving (a player aims where a card lands; the
 * rapid-tap check below aims during animations on purpose, with points taken before).
 */
async function pointOf(page, pile, index = -1) {
  await page.waitForFunction(() => document.getAnimations().length === 0, null, { timeout: 2000 }).catch(() => undefined);
  return page.evaluate(
    ([p, i]) => {
      const pileEl = document.querySelector(`[data-pile="${p}"]`);
      const cards = [...pileEl.querySelectorAll('[data-card]')];
      const el = i >= 0 ? cards.find((c) => Number(c.dataset.index) === i) : cards[cards.length - 1] ?? pileEl;
      const r = el.getBoundingClientRect();
      const top = cards[cards.length - 1] === el || i < 0;
      return { x: r.x + r.width / 2, y: top ? r.y + r.height / 2 : r.y + 8 };
    },
    [pile, index],
  );
}

/** The head card index of the unit an action moves. */
const headOf = (page, action) =>
  page.evaluate((a) => {
    const b = window.__solitaire.game.board;
    const pile = a.from === 'waste' ? b.waste : a.from.startsWith('F') ? b.foundations[Number(a.from[1])] : b.tableau[Number(a.from[1])];
    return pile.length - (a.count ?? 1);
  }, action);

const same = (a, b) => JSON.stringify({ ...a, count: a?.count ?? 1 }) === JSON.stringify({ ...b, count: b?.count ?? 1 });

async function tapAt(page, size, point) {
  if (size.touch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}

/** A touch long-press (I3) through the DevTools protocol: down, 650 ms, up. */
async function longPress(page, cdp, point) {
  const touchPoints = [{ x: point.x, y: point.y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  await page.waitForTimeout(650);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function drag(page, from, to, steps = 12) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
}

/** A move the rules allow now, found in the page: `kind` picks tableau, waste or foundation moves. */
const findMove = (page, predicate) =>
  page.evaluate((src) => {
    // eslint-disable-next-line no-new-func
    const pred = new Function('a', 'b', `return (${src})(a, b)`);
    const s = window.__solitaire;
    const b = s.game.board;
    const piles = ['waste', 'T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
    for (const pile of piles) {
      const cards = pile === 'waste' ? b.waste : b.tableau[Number(pile[1])];
      for (let i = 0; i < cards.length; i += 1) {
        const action = s.tapAction(b, pile, i);
        if (action && pred(action, { pile, index: i, cards: cards.length })) return { pile, index: i, action };
      }
    }
    return null;
  }, predicate.toString());

/** Play ranked hints until `predicate` finds a move (deterministic, through dispatch). */
async function advanceUntil(page, predicate, limit = 60) {
  for (let i = 0; i < limit; i += 1) {
    const found = await findMove(page, predicate);
    if (found) return found;
    if (!(await page.evaluate(() => window.__solitaire.playHint()))) return null;
    await page.waitForTimeout(20);
  }
  return null;
}

async function cardRect(page, pile, index) {
  return page.evaluate(([p, i]) => document.querySelector(`[data-pile="${p}"] [data-index="${i}"]`)?.getBoundingClientRect().toJSON() ?? null, [pile, index]);
}

const sizes = {};

async function interactions(browser, base, size) {
  const label = size.name;
  const r = (sizes[label] = {});
  const { context, offsite } = await newContext(browser, size, base);
  const page = await context.newPage();

  // Tap-to-move (4.2) and the stock.
  await openHarness(page, base, 'seed=11');
  let f0 = await facts(page);
  let move = await advanceUntil(page, (a) => a.type === 'move' && a.to.startsWith('T'));
  f0 = await facts(page);
  if (check(move !== null, `${label}: found a tap-to-move to a column`)) {
    await tapAt(page, size, await pointOf(page, move.pile, move.index));
    await waitMoves(page, f0.moves + 1).catch(() => undefined);
    const f1 = await facts(page);
    check(f1.moves === f0.moves + 1 && same(f1.last, move.action), `${label}: a tap moves ${move.pile}[${move.index}] by 4.2 (${JSON.stringify(f1.last)})`);
    await page.waitForTimeout(250);
    check(/ to column \d/.test(f1.announced) || / to the /.test(f1.announced), `${label}: the move is announced ("${f1.announced}")`);
    r.tap = f1.last;
  }
  {
    const before = await facts(page);
    await tapAt(page, size, await pointOf(page, 'stock'));
    await waitMoves(page, before.moves + 1).catch(() => undefined);
    const after = await facts(page);
    check(after.moves === before.moves + 1 && (after.last?.type === 'draw' || after.last?.type === 'recycle'), `${label}: tapping the stock draws (${after.last?.type})`);
    await page.waitForTimeout(250);
  }
  // A card with no move: it stays, shakes, and is announced.
  {
    const stuck = await page.evaluate(() => {
      const s = window.__solitaire;
      const b = s.game.board;
      for (let t = 0; t < 7; t += 1) {
        const col = b.tableau[t];
        for (let i = 0; i < col.length; i += 1) if (col[i].faceUp && !s.tapAction(b, `T${t}`, i)) return { pile: `T${t}`, index: i };
      }
      return null;
    });
    if (check(stuck !== null, `${label}: found a card with no move`)) {
      const before = await facts(page);
      await tapAt(page, size, await pointOf(page, stuck.pile, stuck.index));
      const animated = await page.evaluate(
        ([p, i]) => document.querySelector(`[data-pile="${p}"] [data-index="${i}"]`).getAnimations().map((a) => a.effect.getKeyframes().map((k) => k.transform ?? '').join('|')),
        [stuck.pile, stuck.index],
      );
      await page.waitForTimeout(100);
      const after = await facts(page);
      check(after.moves === before.moves, `${label}: an illegal tap moves nothing`);
      check(animated.some((k) => k.includes('translateX')), `${label}: the card shakes (${animated.length} animation(s))`);
      check(/^No move for /.test(after.announced), `${label}: it is announced ("${after.announced}")`);
      await page.screenshot({ path: join(SHOTS, `${label}-shake.png`) });
    }
  }
  // Undo: the button and Z.
  {
    const before = await facts(page);
    await tapAt(page, size, await page.getByRole('button', { name: 'Undo' }).first().boundingBox().then((b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })));
    await waitMoves(page, before.moves - 1).catch(() => undefined);
    // The live region is written after the board re-renders, so the move counter can change
    // a frame before the announcement does: wait for the announcement itself.
    await page
      .waitForFunction(() => /^Undo: /.test((document.querySelector('[data-announce]')?.textContent ?? '').replace(/\u200b/g, '')), null, { timeout: 2000 })
      .catch(() => undefined);
    const after = await facts(page);
    check(after.moves === before.moves - 1 && /^Undo: /.test(after.announced), `${label}: Undo takes the last move back ("${after.announced}")`);
    await page.focus('[data-pile][tabindex="0"]');
    await page.keyboard.press('z');
    await waitMoves(page, before.moves - 2).catch(() => undefined);
    check((await facts(page)).moves === before.moves - 2, `${label}: Z undoes too`);
  }
  // Hint: a ring, the counter, the cycle, Esc.
  {
    await page.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => undefined);
    const hintButton = page.getByRole('button', { name: 'Hint' });
    const box = await hintButton.boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const before = await facts(page);
    await tapAt(page, size, at);
    await page.waitForSelector('[data-ring="hint"]', { timeout: 2000 }).catch(() => undefined);
    const one = await facts(page);
    const ring = await page.locator('[data-ring="hint"]').count();
    check(ring === 1 && one.hintsUsed === before.hintsUsed + 1 && one.moves === before.moves, `${label}: Hint rings a move and counts it (hintsUsed ${one.hintsUsed}), playing nothing`);
    check(/^Hint: /.test(one.status), `${label}: the hint is announced ("${one.status}")`);
    await page.screenshot({ path: join(SHOTS, `${label}-hint.png`) });
    await tapAt(page, size, at);
    await page.waitForTimeout(100);
    check((await facts(page)).hintsUsed === before.hintsUsed + 2, `${label}: the next hint counts again`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    check((await page.locator('[data-ring="hint"]').count()) === 0, `${label}: Esc closes the hint`);
  }

  // Drag: a legal drop, and a drop on the felt that returns the cards.
  {
    await openHarness(page, base, 'seed=11');
    const found = await advanceUntil(page, (a) => a.type === 'move' && a.to.startsWith('T'));
    if (check(found !== null, `${label}: found a move to drag`)) {
      const before = await facts(page);
      const home = await cardRect(page, found.pile, found.index);
      const from = await pointOf(page, found.pile, found.index);
      const to = await pointOf(page, found.action.to);
      if (size.touch) {
        // A touch drag through the DevTools protocol.
        const cdp = await context.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
        for (let i = 1; i <= 12; i += 1) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12, id: 1 }] });
        }
        const outlined = await page.locator('[data-ring="drop"]').count();
        await page.screenshot({ path: join(SHOTS, `${label}-dragging.png`) });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        check(outlined >= 1, `${label}: legal piles are outlined while dragging (${outlined})`);
      } else {
        await drag(page, from, to);
        const outlined = await page.locator('[data-ring="drop"]').count();
        await page.screenshot({ path: join(SHOTS, `${label}-dragging.png`) });
        await page.mouse.up();
        check(outlined >= 1, `${label}: legal piles are outlined while dragging (${outlined})`);
      }
      await waitMoves(page, before.moves + 1).catch(() => undefined);
      const after = await facts(page);
      check(after.moves === before.moves + 1 && after.last?.to === found.action.to, `${label}: a drag moves ${found.pile} to ${found.action.to}`);
      await page.waitForTimeout(300);

      // A drop on empty felt (below the board's last row is the felt of the bars' gap; use a point far right of the columns on desktop, or the top row's gap on the phone).
      const again = await findMove(page, (a) => a.type === 'move' && a.to.startsWith('T'));
      if (again) {
        const start = await cardRect(page, again.pile, again.index);
        const p = await pointOf(page, again.pile, again.index);
        const gap = await page.evaluate(() => {
          const s = document.querySelector('[data-pile="waste"]').getBoundingClientRect();
          const f = document.querySelector('[data-pile="F0"]').getBoundingClientRect();
          return { x: (s.right + f.left) / 2, y: s.top - 2 };
        });
        const m0 = (await facts(page)).moves;
        if (size.touch) {
          const cdp = await context.newCDPSession(page);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
          for (let i = 1; i <= 10; i += 1) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x + ((gap.x - p.x) * i) / 10, y: p.y + ((gap.y - p.y) * i) / 10, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await drag(page, p, gap);
          await page.mouse.up();
        }
        await page.waitForTimeout(400);
        const end = await cardRect(page, again.pile, again.index);
        check((await facts(page)).moves === m0 && Math.abs(end.x - start.x) < 1 && Math.abs(end.y - start.y) < 1, `${label}: an illegal drop returns the cards home`);
      }
      results.sizes[label] = { ...(results.sizes[label] ?? {}), dragHome: home };
    }
  }

  // I3: a long-press (touch) or a right-click picks a unit up; tapping a legal pile places it.
  {
    await openHarness(page, base, 'seed=11');
    const found = await advanceUntil(page, (a) => a.type === 'move' && a.to.startsWith('T'));
    if (check(found !== null, `${label}: found a unit to pick up`)) {
      const before = await facts(page);
      const p = await pointOf(page, found.pile, found.index);
      if (size.touch) await longPress(page, await context.newCDPSession(page), p);
      else await page.mouse.click(p.x, p.y, { button: 'right' });
      await page.waitForTimeout(100);
      const picked = await facts(page);
      const rings = { selected: await page.locator('[data-ring="selected"]').count(), drop: await page.locator('[data-ring="drop"]').count() };
      check(picked.moves === before.moves && rings.selected === 1 && rings.drop >= 1 && /^Picked up /.test(picked.announced), `${label}: a ${size.touch ? 'long-press' : 'right-click'} picks the unit up, legal piles outlined ("${picked.announced}")`);
      await page.screenshot({ path: join(SHOTS, `${label}-picked.png`) });
      await tapAt(page, size, await pointOf(page, found.action.to));
      await waitMoves(page, before.moves + 1).catch(() => undefined);
      const after = await facts(page);
      check(after.moves === before.moves + 1 && after.last?.to === found.action.to, `${label}: tapping a legal pile places it`);
    }
  }

  // Double-tap to the foundation. Tap-to-move off: a double-tap sends the card there.
  {
    await openHarness(page, base, 'seed=11&tapToMove=0');
    const found = await advanceUntil(page, (a, w) => a.type === 'move' && a.to.startsWith('F') && w.index === w.cards - 1);
    if (check(found !== null, `${label}: found a card for its foundation`)) {
      const before = await facts(page);
      const p = await pointOf(page, found.pile, found.index);
      if (size.touch) {
        await page.touchscreen.tap(p.x, p.y);
        await page.waitForTimeout(60);
        await page.touchscreen.tap(p.x, p.y);
      } else await page.mouse.dblclick(p.x, p.y);
      await waitMoves(page, before.moves + 1).catch(() => undefined);
      const after = await facts(page);
      check(after.moves === before.moves + 1 && after.last?.to?.startsWith('F'), `${label}: a double-${size.touch ? 'tap' : 'click'} sends ${found.pile} to its foundation (tap-to-move off)`);
    }
    // Tap-to-move on: the first tap already went up; the second does not move the card it exposed.
    await openHarness(page, base, 'seed=11');
    const up = await advanceUntil(page, (a, w) => a.type === 'move' && a.to.startsWith('F') && w.pile !== 'waste' && w.index === w.cards - 1 && w.index > 0);
    if (check(up !== null, `${label}: found a column card for its foundation`)) {
      const before = await facts(page);
      const p = await pointOf(page, up.pile, up.index);
      if (size.touch) {
        await page.touchscreen.tap(p.x, p.y);
        await page.waitForTimeout(60);
        await page.touchscreen.tap(p.x, p.y);
      } else await page.mouse.dblclick(p.x, p.y);
      await page.waitForTimeout(400);
      const after = await facts(page);
      check(after.moves === before.moves + 1 && after.last?.to?.startsWith('F'), `${label}: a double-${size.touch ? 'tap' : 'click'} with tap-to-move on makes exactly one move`);
    }
  }

  // Fast repeated taps during animations: nothing lost, nothing duplicated.
  {
    await openHarness(page, base, 'seed=11');
    const stock = await pointOf(page, 'stock');
    const t0 = await pointOf(page, 'T0');
    const waste = await pointOf(page, 'waste');
    for (let i = 0; i < 40; i += 1) {
      const target = i % 4 === 3 ? waste : i % 7 === 6 ? t0 : stock;
      await tapAt(page, size, target);
    }
    await page.waitForTimeout(500);
    const f = await facts(page);
    const domOk = f.tableau.every((n, i) => n === f.domTableau[i]);
    check(f.cards === 52 && f.unique === 52 && domOk, `${label}: 40 fast taps: 52 cards, all different, the table shows every column (${f.moves} moves)`);
    results.sizes[label] = { ...(results.sizes[label] ?? {}), rapid: f };
  }

  // Screen reader: the focused pile has a label.
  {
    await page.focus('[data-pile][tabindex="0"]');
    await page.keyboard.press('ArrowDown');
    const label2 = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    check(/^(Column \d|Stock|Waste|Foundation \d|\w+ foundation)/.test(label2 ?? ''), `${label}: the focused pile is labelled ("${label2}")`);
  }

  check(offsite.length === 0, `${label}: no request off the dev server or to the API (${offsite.length})`);
  results.network[label] = offsite;
  await context.close();
}

/** 2: reduced motion: no card travels; moves still happen at once. */
async function reducedMotion(browser, base) {
  for (const how of ['os', 'setting']) {
    const { context, offsite } = await newContext(browser, DESKTOP, base, how === 'os' ? { reducedMotion: 'reduce' } : {});
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__anims = [];
      const real = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        window.__anims.push(JSON.stringify(keyframes));
        return real.call(this, keyframes, options);
      };
    });
    await openHarness(page, base, `seed=11${how === 'setting' ? '&reducedMotion=1' : ''}`);
    const found = await advanceUntil(page, (a) => a.type === 'move' && a.to.startsWith('T'));
    await page.evaluate(() => (window.__anims = []));
    const before = await facts(page);
    const head = await page.evaluate(([p, i]) => document.querySelector(`[data-pile="${p}"] [data-index="${i}"]`).dataset.card, [found.pile, found.index]);
    await page.mouse.click(...Object.values(await pointOf(page, found.pile, found.index)));
    await waitMoves(page, before.moves + 1);
    const atOnce = await page.evaluate((code) => document.querySelector(`[data-card="${code}"]`).getBoundingClientRect().toJSON(), head);
    await page.waitForTimeout(300);
    const later = await page.evaluate((code) => document.querySelector(`[data-card="${code}"]`).getBoundingClientRect().toJSON(), head);
    // A draw fades in; a card with no move flashes twice instead of shaking.
    await page.mouse.click(...Object.values(await pointOf(page, 'stock')));
    const stuck = await page.evaluate(() => {
      const s = window.__solitaire;
      const b = s.game.board;
      for (let t = 0; t < 7; t += 1) for (let i = 0; i < b.tableau[t].length; i += 1) if (b.tableau[t][i].faceUp && !s.tapAction(b, `T${t}`, i)) return { pile: `T${t}`, index: i };
      return null;
    });
    if (stuck) await page.mouse.click(...Object.values(await pointOf(page, stuck.pile, stuck.index)));
    await page.waitForTimeout(250);
    const anims = await page.evaluate(() => window.__anims);
    const travels = anims.filter((k) => k.includes('transform'));
    check(anims.length > 0 && travels.length === 0, `reduced motion (${how}): ${anims.length} animation(s), none moves a card (fades only)`);
    check(!stuck || anims.some((k) => k.includes('boxShadow')), `reduced motion (${how}): a card with no move flashes its outline`);
    check(Math.abs(atOnce.x - later.x) < 0.5 && Math.abs(atOnce.y - later.y) < 0.5, `reduced motion (${how}): the moved card is at its new place at once`);
    check(offsite.length === 0, `reduced motion (${how}): no request off the dev server`);
    await context.close();
  }
  // Without reduced motion, the same move travels (the check above means something).
  const { context } = await newContext(browser, DESKTOP, base);
  const page = await context.newPage();
  await openHarness(page, base, 'seed=11');
  const found = await advanceUntil(page, (a) => a.type === 'move' && a.to.startsWith('T'));
  const before = await facts(page);
  await page.mouse.click(...Object.values(await pointOf(page, found.pile, found.index)));
  await waitMoves(page, before.moves + 1);
  const travelling = await page.evaluate(() => document.getAnimations().filter((a) => a.effect.getKeyframes().some((k) => (k.transform ?? '').startsWith('translate('))).length);
  check(travelling > 0, `full motion: the moved card travels (${travelling} animation(s))`);
  await context.close();
}

/** Keyboard: move the roving focus to `pile` (and card `index` in a column, -1: any). */
async function focusTo(page, pile, index = -1) {
  const top = ['stock', 'waste', 'F0', 'F1', 'F2', 'F3'];
  for (let i = 0; i < 60; i += 1) {
    const f = await page.evaluate(() => ({ pile: document.activeElement?.dataset.pile, index: Number(document.activeElement?.dataset.focusIndex) }));
    if (!f.pile) throw new Error('the board lost the focus');
    if (f.pile === pile && (index < 0 || f.index === index)) return;
    let key;
    const inTop = top.includes(f.pile);
    const toTop = top.includes(pile);
    if (inTop && toTop) key = top.indexOf(pile) < top.indexOf(f.pile) ? 'ArrowLeft' : 'ArrowRight';
    else if (inTop && !toTop) key = 'ArrowDown';
    else if (!inTop && toTop) key = 'ArrowUp';
    else if (f.pile !== pile) key = Number(pile[1]) < Number(f.pile[1]) ? 'ArrowLeft' : 'ArrowRight';
    else key = index < f.index ? 'ArrowUp' : 'ArrowDown';
    await page.keyboard.press(key);
  }
  throw new Error(`could not focus ${pile}[${index}]`);
}

/** 3: a whole game, won by one kind of input. */
async function winBy(browser, base, mode) {
  const size = mode === 'taps' ? PHONE : DESKTOP;
  const { context, offsite } = await newContext(browser, size, base);
  const page = await context.newPage();
  const cdp = mode === 'taps' ? await context.newCDPSession(page) : null;
  await openHarness(page, base, `seed=${WIN.seed}&draw=${WIN.drawMode}`);
  const used = { tap: 0, longPress: 0, drag: 0, stock: 0, keys: 0 };
  if (mode === 'keyboard') {
    await page.keyboard.press('Tab');
    const ok = await page.evaluate(() => document.activeElement?.dataset.pile);
    if (!check(ok === 'stock', `win by keyboard: Tab enters the table on the stock (${ok})`)) return;
  }
  let step = 0;
  let tapped = null;
  try {
    for (const action of WIN.actions) {
      const before = (await facts(page)).moves;
      if (action.type === 'draw' || action.type === 'recycle') {
        if (mode === 'keyboard') {
          await page.keyboard.press('d');
          used.keys += 1;
        } else {
          await tapAt(page, size, await pointOf(page, 'stock'));
          tapped = null;
          used.stock += 1;
        }
      } else {
        const head = await headOf(page, action);
        if (mode === 'taps') {
          if (same(await tapActionOf(page, action.from, head), action)) {
            // I5: a second tap on the same pile within 300 ms of a tap that moved is ignored.
            if (tapped === action.from) await page.waitForTimeout(DOUBLE_TAP_MS + 20);
            await page.touchscreen.tap(...Object.values(await pointOf(page, action.from, head)));
            tapped = action.from;
            used.tap += 1;
          } else {
            await longPress(page, cdp, await pointOf(page, action.from, head));
            await page.touchscreen.tap(...Object.values(await pointOf(page, action.to)));
            tapped = null;
            used.longPress += 1;
          }
        } else if (mode === 'drag') {
          await drag(page, await pointOf(page, action.from, head), await pointOf(page, action.to), 8);
          await page.mouse.up();
          used.drag += 1;
        } else {
          await focusTo(page, action.from, action.from.startsWith('T') ? head : -1);
          await page.keyboard.press('Enter');
          await focusTo(page, action.to);
          await page.keyboard.press('Enter');
          used.keys += 1;
        }
      }
      await waitMoves(page, before + 1, 4000);
      const m = await facts(page);
      if (!same(m.last, action)) throw new Error(`step ${step}: played ${JSON.stringify(m.last)} instead of ${JSON.stringify(action)}`);
      step += 1;
    }
  } catch (e) {
    check(false, `win by ${mode}: stopped at step ${step} of ${WIN.actions.length}: ${e.message}`);
    await page.screenshot({ path: join(SHOTS, `win-${mode}-failed.png`) });
    await context.close();
    return;
  }
  await page.waitForTimeout(300);
  const f = await facts(page);
  const tops = await page.evaluate(() => ['F0', 'F1', 'F2', 'F3'].map((p) => document.querySelector(`[data-pile="${p}"] [data-card]`)?.dataset.card));
  check(f.onFoundations === 52 && tops.every((c) => c?.startsWith('K')), `win by ${mode}: all 52 cards on the foundations in ${f.moves} moves (${JSON.stringify(used)})`);
  check(offsite.length === 0, `win by ${mode}: no request off the dev server (${offsite.length})`);
  results.games[mode] = { moves: f.moves, used };
  await page.screenshot({ path: join(SHOTS, `win-${mode}.png`) });
  await context.close();
}

/** The harness at the point of the scripted win where Finish is offered (#24). */
async function openFinish(page, base, query = '') {
  await page.goto(`${base}/e2e/solitaire/harness.html?position=finish&past=1&header=57${query}`);
  await page.waitForSelector('[data-board] [data-pile="T0"]', { timeout: 30000 });
  await page.waitForFunction(() => window.__solitaire?.game?.board);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
}

/** Running card animations that move a card (travel), and those that only fade. */
const runningMotion = (page) =>
  page.evaluate(() => {
    const kinds = { travel: 0, fade: 0, other: 0 };
    for (const a of document.getAnimations()) {
      const frames = a.effect?.getKeyframes?.() ?? [];
      if (!a.effect?.target?.closest?.('[data-board]')) continue;
      if (frames.some((k) => String(k.transform ?? '').startsWith('translate('))) kinds.travel += 1;
      else if (frames.some((k) => k.opacity !== undefined)) kinds.fade += 1;
      else kinds.other += 1;
    }
    return kinds;
  });

async function press(page, size, locator) {
  await locator.scrollIntoViewIfNeeded(); // the results dialog scrolls inside the table at 360 x 640
  const box = await locator.boundingBox();
  if (size.touch) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await locator.click();
}

async function finishAndResults(browser, base, size) {
  const label = `finish ${size.name}`;
  const { context, offsite } = await newContext(browser, size, base);
  const page = await context.newPage();
  await openFinish(page, base);
  const before = await facts(page);
  check(before.stock === 0 && before.waste === 0 && before.onFoundations < 52, `${label}: the scripted win reaches a certain win with ${52 - before.onFoundations} cards left`);
  const finish = page.getByRole('button', { name: 'Finish' });
  check(await finish.isVisible(), `${label}: Finish is offered`);
  await page.screenshot({ path: join(SHOTS, `${size.name}-finish-offered.png`) });
  await press(page, size, finish);
  const at = await facts(page);
  check(at.onFoundations === 52 && at.moves === before.moves + (52 - before.onFoundations), `${label}: the game is won at once, one action per card (${at.moves - before.moves})`);
  let travel = 0;
  const tops = new Set();
  for (let i = 0; i < 12; i += 1) {
    travel = Math.max(travel, (await runningMotion(page)).travel);
    tops.add(await page.evaluate(() => ['F0', 'F1', 'F2', 'F3'].map((p) => document.querySelector(`[data-pile="${p}"] [data-card]`)?.dataset.card ?? '').join()));
    await page.waitForTimeout(40);
  }
  check(travel >= 1 && tops.size >= 3, `${label}: the cards travel up one by one (${tops.size} foundation states seen)`);
  await page.waitForSelector('[data-celebration]', { timeout: 8000 });
  await page.screenshot({ path: join(SHOTS, `${size.name}-celebration.png`) });
  const win = await page.evaluate(() => document.querySelector('[aria-live="assertive"]')?.textContent ?? '');
  check(/^You won! Score \d+\. \d+ moves in 1:23\.$/.test(win), `${label}: the win is announced assertively ("${win}")`);
  await press(page, size, page.locator('[data-celebration] [data-title]'));
  const dialog = page.getByRole('dialog', { name: 'You won' });
  await dialog.waitFor({ timeout: 3000 });
  await page.waitForTimeout(200);
  const layout = await page.evaluate(() => {
    const root = document.querySelector('[data-results]');
    const rect = root.firstElementChild.getBoundingClientRect();
    const buttons = [...root.querySelectorAll('button')].map((b) => b.getBoundingClientRect().height);
    const rows = Object.fromEntries([...root.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
    const smallest = Math.min(...[...root.querySelectorAll('dt, dd, p, h2, button')].map((el) => parseFloat(getComputedStyle(el).fontSize)));
    return { overflowX: root.scrollWidth - root.clientWidth, left: rect.left, right: rect.right, width: window.innerWidth, buttons, rows, smallest, focused: document.activeElement?.id };
  });
  check(layout.overflowX <= 0 && layout.left >= 0 && layout.right <= layout.width, `${label}: the results fit the width (${Math.round(layout.left)}..${Math.round(layout.right)} of ${layout.width})`);
  check(layout.buttons.length === 3 && layout.buttons.every((h) => h >= 48), `${label}: three actions, each at least 48 px tall (${layout.buttons.join(', ')})`);
  check(layout.smallest >= 13, `${label}: no text under 13 px (${layout.smallest})`);
  check(layout.focused === 'solitaire-results-title', `${label}: focus is on the results heading`);
  // #27: the harness's earlier wins took 3:20 and 120 moves, so this win's time and moves are flagged as new bests.
  check(
    layout.rows.Time === '1:23 · new best (was 3:20)' && layout.rows.Moves === `${at.moves} · new best (was 120)` && 'Personal best' in layout.rows && layout.rows['Win streak'] === '3 games',
    `${label}: time, moves, best and streak (${JSON.stringify(layout.rows)})`,
  );
  await page.screenshot({ path: join(SHOTS, `${size.name}-results.png`), fullPage: false });
  results.sizes[size.name] = { ...(results.sizes[size.name] ?? {}), results: layout };
  await press(page, size, dialog.getByRole('button', { name: 'Restart this deal' }));
  await press(page, size, dialog.getByRole('button', { name: 'Back to library' }));
  const host = await page.evaluate(() => ({ restarts: window.__solitaire.restarts, exits: window.__solitaire.exits }));
  check(host.restarts.length === 1 && host.restarts[0].seed === WIN.seed && host.exits === 1, `${label}: Restart this deal (seed ${host.restarts[0]?.seed}) and Back to library reach the host`);
  await press(page, size, dialog.getByRole('button', { name: 'New game' }));
  await page.waitForFunction(() => window.__solitaire.newGames === 1, null, { timeout: 2000 }).catch(() => undefined);
  check((await page.evaluate(() => window.__solitaire.newGames)) === 1 && (await page.locator('[data-results]').count()) === 0, `${label}: New game deals a new game`);
  check(offsite.length === 0, `${label}: no request off the dev server (${offsite.length})`);
  await context.close();
}

/** Skipping the playback gives the same final game and score as watching it (#24). */
async function finishSkipped(browser, base) {
  const { context, offsite } = await newContext(browser, DESKTOP, base);
  const page = await context.newPage();
  const final = async () => {
    await page.waitForSelector('[data-results], [data-celebration]', { timeout: 8000 });
    if (await page.locator('[data-celebration]').count()) await page.getByRole('button', { name: 'Skip' }).click();
    await page.getByRole('dialog', { name: 'You won' }).waitFor();
    return page.evaluate(() => ({ game: JSON.stringify(window.__solitaire.game), score: document.querySelector('[data-result="score"]')?.textContent }));
  };
  await openFinish(page, base);
  await page.getByRole('button', { name: 'Finish' }).click();
  const watched = await final();
  await openFinish(page, base);
  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  const skippedAt = await page.evaluate(() => document.querySelector('[data-bar="finish"]') === null);
  const skipped = await final();
  check(skippedAt && watched.game === skipped.game && watched.score === skipped.score, `finish: skipping gives the same final game and score as watching (${watched.score} = ${skipped.score})`);
  // "always" finishes by itself; Timed scores are the same either way too.
  await openFinish(page, base, '&autoFinish=always');
  const always = await page.evaluate(() => window.__solitaire.game.board.foundations.flat().length);
  check(always === 52, 'finish: with "always" the game finishes by itself');
  check(offsite.length === 0, `finish: no request off the dev server (${offsite.length})`);
  await context.close();
}

/** Reduced motion: the playback fades, nothing travels, and the results come without a celebration (A8). */
async function finishReduced(browser, base) {
  const { context, offsite } = await newContext(browser, SMALL, base, { reducedMotion: 'reduce' });
  const page = await context.newPage();
  await openFinish(page, base);
  await press(page, SMALL, page.getByRole('button', { name: 'Finish' }));
  const seen = { travel: 0, fade: 0 };
  for (let i = 0; i < 12; i += 1) {
    const m = await runningMotion(page);
    seen.travel = Math.max(seen.travel, m.travel);
    seen.fade = Math.max(seen.fade, m.fade);
    await page.waitForTimeout(40);
  }
  await page.getByRole('dialog', { name: 'You won' }).waitFor({ timeout: 8000 });
  const celebrated = await page.locator('[data-celebration]').count();
  check(seen.travel === 0 && seen.fade >= 1 && celebrated === 0, `finish, reduced motion: cards fade (${seen.fade}), none travels (${seen.travel}), no celebration`);
  await page.screenshot({ path: join(SHOTS, 'reduced-results.png') });
  check(offsite.length === 0, `finish, reduced motion: no request off the dev server (${offsite.length})`);
  await context.close();
}

const { base, stop } = await startServer();
const browser = await chromium.launch({ headless: false });
try {
  for (const size of [PHONE, DESKTOP]) await interactions(browser, base, size);
  await reducedMotion(browser, base);
  for (const mode of ['taps', 'drag', 'keyboard']) await winBy(browser, base, mode);
  for (const size of [SMALL, PHONE, DESKTOP]) await finishAndResults(browser, base, size);
  await finishSkipped(browser, base);
  await finishReduced(browser, base);
} finally {
  await browser.close();
  stop();
}

results.sizes = { ...results.sizes, ...sizes };
writeFileSync(join(SHOTS, 'results.json'), JSON.stringify({ failures, ...results }, null, 2));
console.log(failures.length === 0 ? '\nAll Solitaire play checks passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
