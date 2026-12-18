#!/usr/bin/env node
// Retro Adventure in the library (#82), end to end, in a real headful Chromium (never
// headless: AGENTS.md), against the Vite dev server:
//
//   npm run e2e:retro-adventure --workspace=web     # = xvfb-run -a node e2e/retro-adventure.e2e.mjs
//
// Every request off the dev server (and to /api) is refused and counted; the count must be 0.
// What it proves:
//  1. The library shows the card with its honest availability line ("Game files not on this device yet").
//  2. No Phaser or legacy-runtime code is requested before Play (the lazy chunk).
//  3. Play opens the game: Phaser and the runtime load and the practice level renders on a
//     canvas, with no error (movement is play.e2e.mjs's and #86's).
//  4. Back returns to the library; the game's canvas is gone, and the library still works.
//  5. INT-02 (#83), under React StrictMode (the dev server): 20 library → game → back cycles,
//     a New game inside the game, a profile switch and opening Solitaire leave no canvas and,
//     after a forced garbage collection, no retained Phaser.Game or AudioContext; the heap is
//     sampled every 5 cycles (CDP) and written to results.json. location.href ends where the
//     navigation put it and the game itself adds no history entry.
//  6. #86, the keyboard alone: Tab and Enter from the library to the game's page, the
//     controls sheet (move "Move right" to L, stored for the profile), Play, the remapped key
//     moves the hero, Esc pauses with focus on Resume, Enter resumes with focus back on the
//     game screen, and the key hint names the player's keys.
//  7. #87, on a phone (touch emulation, coarse pointer): the on-screen controller surrounds
//     the picture without covering it, a tap on Pause opens the pause menu, Resume
//     closes it, and a held D-pad finger moves the hero.
//  8. IN-03, #88, on the phone: Large buttons, 40% opacity, the left-handed mirror and a
//     drag in the Move touch controls editor all apply, never put a control over the
//     picture, and survive a reload (stored on the device); Classic gestures turns the
//     visible controls off and the picture itself on, and back; Reset restores the
//     defaults; a keyboard key offers to hide the touch controls, and they come back.
//  9. The Android acceptance driver's script plays the three practice levels to the end.
// 10. A fake controller (#89): D-pad and stick (dead zone) move the hero, Start pauses, the
//     menu moves with the D-pad and South, unplugging pauses, a remap is stored, the controls
//     test lights actions from both devices; without the Gamepad API the settings say so.
// 11. TIME-01 (#90): the campaign clock runs at the 80 ms world cadence whatever the display
//     rate (measured with frames paced at 30 Hz and at up to 120 Hz), stops while hidden, and a
//     pause and reload resume it where it was: the Classic countdown is never refilled.
// 12. SAVE-01/SAVE-03 (#91): ten seconds of play write to IndexedDB only a few times (no
//     per-frame writes); level 1 completed, then a reload with no pause resumes at the start
//     of level 2; the pause menu says Saved; Save and exit leaves; the library's Resume line
//     says "Level 2 … Resume from start of level"; a campaign made with other game files is
//     kept and says which files it needs, never played with the wrong ones.
// Screenshots go to SHOTS_DIR (default e2e/results/retro-adventure/).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, PLAYER_A, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5317);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'retro-adventure'));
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
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await signInDevice(context, server.base, PLAYER_A, { profiles: ['Player B'] });
  const origin = new URL(server.base).origin;
  const offsite = [];
  const engine = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith('/api')) {
      offsite.push(route.request().url());
      return route.abort();
    }
    // The dev server's `?url` module only names the file; the script itself is the plain path.
    if (/phaser|retro-legacy-princejs/.test(url.pathname) && !url.searchParams.has('url')) engine.push(url.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e)));

  await page.goto(`${server.base}/`);
  const card = page.getByRole('article', { name: 'Retro Adventure' });
  await card.waitFor({ timeout: 60000 });
  const line = card.locator('[data-availability]');
  await line.waitFor();
  check((await line.textContent()) === 'Practice levels included · Game files not on this device yet', 'the card says the campaign needs the player’s files');
  check((await line.getAttribute('data-availability')) === 'needs-files', 'the card is not marked ready');
  check(!(await card.textContent()).match(/offline ready/i), 'the card never says "Offline ready"');
  await page.waitForTimeout(2500); // the library's idle preload of game views
  check(engine.length === 0, `no engine code before Play (${engine.join(', ') || 'none'})`);
  await page.screenshot({ path: join(SHOTS, 'library.png') });

  await card.getByRole('link', { name: 'Play Retro Adventure' }).click();
  await page.waitForURL(/\/play\/retro-adventure/);
  const canvas = page.locator('[data-adventure-stage] canvas');
  check(await canvas.waitFor({ timeout: 60000 }).then(() => true, () => false), 'Play opens the game: the stage has a canvas');
  check(engine.some((p) => p.includes('phaser')) && engine.some((p) => p.includes('retro-legacy-princejs')), 'Phaser and the runtime load on entry');
  await page.waitForTimeout(1500);
  // The arrow keys reach the hero through the input core (#85): the picture changes.
  const still = await canvas.screenshot();
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1500);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(300);
  check(!(await canvas.screenshot()).equals(still), 'holding the right arrow moves the hero (the canvas changes)');
  await page.screenshot({ path: join(SHOTS, 'game.png') });
  check(!(await page.locator('[data-game="retro-adventure"] [role="alert"]').count()), 'the game started without an error');

  await page.goBack();
  await page.getByRole('article', { name: 'Retro Adventure' }).waitFor({ timeout: 30000 });
  check((await page.locator('[data-adventure-stage]').count()) === 0 && (await page.locator('canvas').count()) === 0, 'Back returns to the library and the game’s canvas is gone');

  // 5. INT-02: cycles, a new campaign, a profile switch, then Solitaire.
  const cdp = await context.newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  const count = async (expression) => {
    const proto = await cdp.send('Runtime.evaluate', { expression });
    if (!proto.result.objectId) return 0;
    const found = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId });
    const len = await cdp.send('Runtime.callFunctionOn', { objectId: found.objects.objectId, functionDeclaration: 'function () { return this.length; }', returnByValue: true });
    return len.result.value;
  };
  const retained = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    return {
      phaserGames: await count('window.Phaser ? window.Phaser.Game.prototype : undefined'),
      audioContexts: await count('AudioContext.prototype'),
      canvases: await page.locator('canvas').count(),
      heapUsedMB: Math.round(((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576) * 10) / 10,
    };
  };
  const openGame = async () => {
    await page.getByRole('article', { name: 'Retro Adventure' }).getByRole('link', { name: 'Play Retro Adventure' }).click();
    await page.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await page.waitForTimeout(400);
  };
  const backToLibrary = async () => {
    await page.goBack();
    await page.getByRole('article', { name: 'Retro Adventure' }).waitFor({ timeout: 30000 });
  };
  const samples = [];
  const urlChanges = [];
  let maxCanvases = 0;
  for (let cycle = 1; cycle <= 20; cycle += 1) {
    await openGame();
    const entered = await page.evaluate(() => ({ href: location.href, history: history.length }));
    await page.waitForTimeout(300);
    maxCanvases = Math.max(maxCanvases, await page.locator('canvas').count());
    const playing = await page.evaluate(() => ({ href: location.href, history: history.length }));
    if (playing.href !== entered.href || playing.history !== entered.history) urlChanges.push({ cycle, entered, playing });
    await backToLibrary();
    if (cycle % 5 === 0) samples.push({ cycle, ...(await retained()) });
  }
  console.log(`     heap samples: ${JSON.stringify(samples)}`);
  check(urlChanges.length === 0, `the game never changes location.href or history.length while playing (${urlChanges.length ? JSON.stringify(urlChanges) : 'none'})`);
  check(maxCanvases === 1, `one canvas at a time while playing (max ${maxCanvases})`);
  check(samples.every((x) => x.phaserGames === 0 && x.canvases === 0), 'no Phaser.Game or canvas retained after any 5 cycles');
  check(samples.every((x) => x.audioContexts === 0), 'no AudioContext retained after any 5 cycles');
  const growth = samples.at(-1).heapUsedMB - samples[0].heapUsedMB;
  check(growth < 15, `heap does not grow with cycles (cycle 5 → 20: ${growth.toFixed(1)} MB)`);

  // A new campaign inside the game: still exactly one canvas, and none left after leaving.
  await openGame();
  await page.getByRole('button', { name: /new game/i }).first().click();
  // A campaign in progress is never ended without a yes (#93): the dialog asks first.
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'New game', exact: true });
  check(await confirm.waitFor({ timeout: 5000 }).then(() => true, () => false), 'New game asks before it ends the campaign');
  await confirm.click();
  await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  check((await page.locator('canvas').count()) === 1, 'New game leaves exactly one canvas');
  await backToLibrary();

  // A profile switch (in the app, no reload), then the game under the new profile.
  await page.locator('a[href="/settings"]').first().click();
  await page.locator('a[href="/profiles"]').first().click();
  // Player A's second profile (a player's profiles, #138); another player would be another account.
  await page.getByRole('button', { name: 'Switch to Player B' }).click();
  await page.waitForFunction(() => document.querySelector('[aria-current="true"] h2')?.textContent?.trim() === 'Player B');
  await page.locator('a[href="/"]').first().click();
  await page.getByRole('article', { name: 'Retro Adventure' }).waitFor({ timeout: 30000 });
  await openGame();
  await backToLibrary();

  await page.getByRole('article', { name: 'Solitaire' }).getByRole('link', { name: 'Play Solitaire' }).click();
  check(await page.waitForURL(/\/play\/solitaire/, { timeout: 30000 }).then(() => true, () => false), 'the library still opens another game');
  await page.waitForTimeout(800);
  const after = await retained();
  console.log(`     after new campaign, profile switch and Solitaire: ${JSON.stringify(after)}`);
  check(after.phaserGames === 0 && after.audioContexts === 0, 'no runtime instance retained after a new campaign, a profile switch and Solitaire');
  await page.screenshot({ path: join(SHOTS, 'solitaire-after.png') });
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ samples, after, maxCanvases }, null, 2)}\n`);

  // 6. Keyboard only (#86): no click from here on.
  const focusedName = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el ? (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() : '';
    });
  const tabTo = async (pattern, max = 80) => {
    const seen = [];
    for (let i = 0; i < max; i += 1) {
      const name = await focusedName();
      if (pattern.test(name)) return true;
      seen.push(name.slice(0, 40));
      await page.keyboard.press('Tab');
    }
    if (pattern.test(await focusedName())) return true;
    console.log(`     Tab passed: ${[...new Set(seen)].join(' | ')}`);
    return false;
  };
  await page.goto(`${server.base}/`);
  await page.getByRole('article', { name: 'Retro Adventure' }).waitFor({ timeout: 30000 });
  check(await tabTo(/^About Retro Adventure$/), 'Tab reaches the game’s page link in the library');
  await page.keyboard.press('Enter');
  const details = await page
    .getByRole('heading', { level: 1, name: 'Retro Adventure' })
    .waitFor({ timeout: 30000 })
    .then(() => true, () => false);
  if (!details) await page.screenshot({ path: join(SHOTS, 'keyboard-details-missing.png') });
  check(details && /\/games\/retro-adventure/.test(page.url()), `Enter opens the game’s page (${page.url()}, h1: ${(await page.locator('h1').allTextContents()).join(' / ')})`);
  check(await tabTo(/^Retro Adventure settings$/), 'Tab reaches the game’s settings button');
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Retro Adventure settings' });
  check(await sheet.waitFor({ timeout: 30000 }).then(() => true, () => false), 'Enter opens the controls sheet');
  check(await tabTo(/^Move right, key 1: Right arrow/, 30), 'Tab reaches the Move right key');
  await page.keyboard.press('Enter');
  check(/^Press a key for Move right/.test(await focusedName()), 'Enter waits for a new key, with focus on it');
  await page.keyboard.press('KeyL');
  check((await sheet.locator('[data-controls-notice]').textContent()).includes('Move right: L'), 'L is now Move right (the sheet says so)');
  await page.screenshot({ path: join(SHOTS, 'keyboard-controls-sheet.png') });
  await page.keyboard.press('Escape');
  check(await sheet.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false), 'Esc closes the sheet');
  check(await tabTo(/^(Play|Resume) Retro Adventure, Relaxed$/), 'Tab reaches Play, Relaxed');
  await page.keyboard.press('Enter');
  const stage = page.locator('[data-adventure-stage]');
  check(await page.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 }).then(() => true, () => false), 'Enter starts the game');
  check(await page.waitForFunction(() => document.activeElement?.hasAttribute('data-adventure-stage'), undefined, { timeout: 30000 }).then(() => true, () => false), 'the game screen takes focus when play starts');
  check(/^L and .* move|Left arrow and L move/.test((await page.locator('#adventure-keys-hint').textContent()) ?? ''), `the key hint names the remapped key (${await page.locator('#adventure-keys-hint').textContent()})`);
  await page.waitForTimeout(1200);
  const before = await stage.locator('canvas').screenshot();
  await page.keyboard.down('KeyL');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyL');
  await page.waitForTimeout(300);
  check(!(await stage.locator('canvas').screenshot()).equals(before), 'the remapped L moves the hero (the canvas changes)');
  await page.keyboard.press('Escape');
  const pauseMenu = page.getByRole('dialog', { name: 'Paused' });
  check(await pauseMenu.waitFor({ timeout: 10000 }).then(() => true, () => false), 'Esc opens the pause menu');
  check((await focusedName()) === 'Resume', 'the pause menu takes focus on Resume');
  await page.screenshot({ path: join(SHOTS, 'keyboard-paused.png') });
  const frozen = await stage.screenshot();
  await page.keyboard.down('KeyL');
  await page.waitForTimeout(1000);
  await page.keyboard.up('KeyL');
  check((await stage.screenshot()).equals(frozen), 'the game does not move while paused, even with a key held');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // Controls
  check(await pauseMenu.getByRole('button', { name: /^Move right, key 1: L/ }).isVisible(), 'Controls in the pause menu shows the profile’s keys');
  await page.keyboard.press('Shift+Tab');
  check((await focusedName()) === 'Resume', 'Shift+Tab moves back to Resume inside the menu');
  await page.keyboard.press('Shift+Tab');
  check((await page.evaluate(() => document.activeElement?.closest('[data-pause-menu]') !== null)), 'Shift+Tab from the first control wraps inside the menu');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  check(await pauseMenu.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false), 'Enter on Resume closes the menu');
  check(await page.evaluate(() => document.activeElement?.hasAttribute('data-adventure-stage') ?? false), 'resume gives focus back to the game screen');
  const resumed = await stage.locator('canvas').screenshot();
  await page.keyboard.down('KeyL');
  await page.waitForTimeout(1200);
  await page.keyboard.up('KeyL');
  check(!(await stage.locator('canvas').screenshot()).equals(resumed), 'after resume the keys drive the hero again');

  // 7. A phone (#87): the touch controller, real touches.
  {
    const phone = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    await signInDevice(phone, server.base);
    await phone.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname.startsWith('/api')) {
        offsite.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    const mobile = await phone.newPage();
    mobile.on('pageerror', (e) => errors.push(String(e)));
    await mobile.goto(`${server.base}/play/retro-adventure`);
    const pad = mobile.locator('[data-touch="dpad"]');
    check(await pad.waitFor({ timeout: 60000 }).then(() => true, () => false), 'on a phone the on-screen controls show');
    const canvas = mobile.locator('[data-adventure-stage] canvas');
    check(await canvas.waitFor({ timeout: 60000 }).then(() => true, () => false), 'the game starts inside the controller');
    await mobile.waitForTimeout(1500);
    const pic = await canvas.boundingBox();
    const boxes = await mobile.locator('[data-touch]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    const covered = boxes.filter((b) => b.x < pic.x + pic.width && b.x + b.width > pic.x && b.y < pic.y + pic.height && b.y + b.height > pic.y);
    check(covered.length === 0, `no control covers the picture (${covered.length} overlap)`);
    const cdp = await phone.newCDPSession(mobile);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    const at = async (sel, dx = 0) => {
      const b = await mobile.locator(sel).boundingBox();
      return { x: b.x + b.width / 2 + dx, y: b.y + b.height / 2, id: 1, radiusX: 4, radiusY: 4, force: 1 };
    };
    const before = await canvas.screenshot();
    const right = await at('[data-touch="dpad"]', 55);
    await touch('touchStart', [right]);
    await mobile.waitForTimeout(1500);
    await touch('touchEnd', [right]);
    await mobile.waitForTimeout(300);
    check(!(await canvas.screenshot()).equals(before), 'a finger held on the D-pad moves the hero');
    const pause = await at('[data-touch="pause"]');
    await touch('touchStart', [pause]);
    await touch('touchEnd', [pause]);
    const menu = mobile.getByRole('dialog', { name: 'Paused' });
    check(await menu.waitFor({ timeout: 10000 }).then(() => true, () => false), 'a tap on Pause opens the pause menu');
    await mobile.screenshot({ path: join(SHOTS, 'touch-paused.png') });
    await menu.getByRole('button', { name: 'Resume' }).tap();
    check(await menu.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false), 'Resume (a tap) closes it');
    await mobile.screenshot({ path: join(SHOTS, 'touch-playing.png') });

    // 8. IN-03: customise, persist, gestures, reset, physical input.
    const tapAt = async (point) => {
      const p = { ...point, id: 2, radiusX: 4, radiusY: 4, force: 1 };
      await touch('touchStart', [p]);
      await touch('touchEnd', [p]);
    };
    const openControls = async () => {
      await tapAt(await at('[data-touch="pause"]'));
      await menu.waitFor({ timeout: 10000 });
      await menu.getByRole('button', { name: 'Controls', exact: true }).tap();
    };
    const resume = async () => {
      await menu.getByRole('button', { name: 'Resume' }).tap();
      await menu.waitFor({ state: 'detached', timeout: 10000 });
    };
    const geometry = () =>
      mobile.evaluate(() => {
        const r = (el) => el && el.getBoundingClientRect().toJSON();
        const canvas = r(document.querySelector('[data-adventure-stage] canvas'));
        const controls = [...document.querySelectorAll('[data-touch]')].map((el) => ({ name: el.getAttribute('data-touch'), ...r(el), opacity: getComputedStyle(el.closest('[data-touch-group], [data-touch="dpad"], [data-touch="joystick"]') ?? el).opacity }));
        return { canvas, controls };
      });
    const noOverlap = (g) => g.controls.filter((c) => c.x < g.canvas.x + g.canvas.width && c.x + c.width > g.canvas.x && c.y < g.canvas.y + g.canvas.height && c.y + c.height > g.canvas.y).map((c) => c.name);
    const find = (g, name) => g.controls.find((c) => c.name === name);

    await openControls();
    await menu.getByRole('radio', { name: 'Large' }).tap();
    await menu.getByLabel(/Opacity/).fill('40');
    await menu.getByRole('checkbox', { name: /Left-handed/ }).tap();
    await resume();
    let g = await geometry();
    check(find(g, 'jump').width >= 88, `Large makes Jump bigger (${Math.round(find(g, 'jump').width)} px)`);
    check(Math.abs(Number(find(g, 'dpad').opacity) - 0.4) < 0.01, `opacity 40% applies (${find(g, 'dpad').opacity})`);
    check(find(g, 'dpad').x > g.canvas.x + g.canvas.width && find(g, 'jump').x + find(g, 'jump').width < g.canvas.x, 'the mirror puts the D-pad right and Jump and Action left');
    check(noOverlap(g).length === 0, `after resizing and mirroring no control covers the picture (${noOverlap(g).join(', ') || 'none'})`);

    // Drag the D-pad in the editor.
    await tapAt(await at('[data-touch="pause"]'));
    await menu.waitFor({ timeout: 10000 });
    await menu.getByRole('button', { name: 'Move touch controls' }).tap();
    const editor = mobile.getByRole('region', { name: 'Move touch controls' });
    check(await editor.waitFor({ timeout: 10000 }).then(() => true, () => false), 'Move touch controls opens the drag editor');
    const before8 = find(await geometry(), 'dpad');
    const from = { x: before8.x + before8.width / 2, y: before8.y + before8.height / 2, id: 3, radiusX: 4, radiusY: 4, force: 1 };
    await touch('touchStart', [from]);
    for (let i = 1; i <= 10; i += 1) {
      await touch('touchMove', [{ ...from, y: from.y - 15 * i }]);
      await mobile.waitForTimeout(40);
    }
    await mobile.waitForTimeout(300); // rest the finger, as a person does, so the lift is no fling
    await touch('touchEnd', []); // the only finger lifts: CDP takes the points still down
    await mobile.waitForTimeout(200);
    const moved = find(await geometry(), 'dpad');
    check(moved.y < before8.y - 20, `dragging moves the D-pad up (${Math.round(before8.y)} → ${Math.round(moved.y)})`);
    await editor.getByRole('button', { name: 'Done' }).tap();
    await resume();
    g = await geometry();
    const placed = find(g, 'dpad');
    check(noOverlap(g).length === 0, 'after the drag no control covers the picture');
    await mobile.screenshot({ path: join(SHOTS, 'touch-customised.png') });

    // Reload: everything was stored on the device.
    await mobile.reload();
    await mobile.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await mobile.waitForTimeout(1500);
    g = await geometry();
    const kept = find(g, 'dpad');
    check(Math.abs(kept.y - placed.y) < 2 && kept.x > g.canvas.x + g.canvas.width && Math.abs(Number(kept.opacity) - 0.4) < 0.01 && find(g, 'jump').width >= 88, `after a reload the size, opacity, mirror and dragged place are kept (D-pad y ${Math.round(kept.y)})`);

    // Classic gestures: no visible controls; the picture itself moves the hero.
    await openControls();
    await menu.getByRole('radio', { name: 'Classic gestures' }).tap();
    await resume();
    g = await geometry();
    check(!find(g, 'dpad') && !find(g, 'jump') && find(g, 'pause') && find(g, 'info'), 'Classic gestures: no D-pad or buttons, Time and Pause stay');
    const leftThird = { x: g.canvas.x + g.canvas.width * 0.12, y: g.canvas.y + g.canvas.height * 0.5, id: 4, radiusX: 4, radiusY: 4, force: 1 };
    const heroWhileHeld = async (point) => {
      const seen = new Set();
      await touch('touchStart', [point]);
      for (let i = 0; i < 15; i += 1) {
        seen.add(await mobile.locator('[data-adventure-stage]').getAttribute('data-hero-action'));
        await mobile.waitForTimeout(100);
      }
      await touch('touchEnd', [point]);
      await mobile.waitForTimeout(600);
      return [...seen];
    };
    const moving = (actions) => actions.some((a) => /run|turn|step/.test(a ?? ''));
    const held8 = await heroWhileHeld(leftThird);
    check(moving(held8), `Classic gestures: holding the left third of the picture moves the hero (${held8.join(', ')})`);
    // Back to buttons: touching the picture does nothing any more (one handler only).
    await openControls();
    await menu.getByRole('radio', { name: 'Buttons' }).tap();
    await resume();
    await mobile.waitForTimeout(1200);
    const held9 = await heroWhileHeld(leftThird);
    check(!moving(held9), `back on Buttons, touching the picture no longer moves the hero (${held9.join(', ')})`);

    // Reset.
    await openControls();
    await menu.getByRole('button', { name: 'Reset touch controls' }).tap();
    await resume();
    g = await geometry();
    check(find(g, 'dpad').x + find(g, 'dpad').width < g.canvas.x && Number(find(g, 'dpad').opacity) > 0.8 && find(g, 'jump').width < 88, 'Reset touch controls restores the defaults');

    // A keyboard key: the offer to hide, then Show brings them back.
    await mobile.keyboard.press('ArrowRight');
    const offer = mobile.locator('[data-touch-offer]');
    check(await offer.waitFor({ timeout: 5000 }).then(() => true, () => false), 'a keyboard key offers to hide the touch controls');
    await offer.getByRole('button', { name: 'Hide touch controls' }).tap();
    check((await mobile.locator('[data-touch="dpad"]').count()) === 0, 'Hide hides them (Time and Pause stay)');
    await mobile.getByRole('button', { name: 'Show touch controls' }).tap();
    check((await mobile.locator('[data-touch="dpad"]').count()) === 1, 'Show touch controls brings them back');
    await phone.close();
  }

  // 9. The Practice pack plays to its end (#82, OFF-02): the Android acceptance driver's own
  // script (apps/android/.../assets/retro-adventure-driver.js), run here in headful Chromium.
  {
    const driver = readFileSync(resolve(WEB, '..', 'android', 'app', 'src', 'androidTest', 'assets', 'retro-adventure-driver.js'), 'utf8');
    const player = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    await signInDevice(player, server.base);
    await player.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname.startsWith('/api')) {
        offsite.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    const game = await player.newPage();
    game.on('pageerror', (e) => errors.push(String(e)));
    await game.goto(`${server.base}/play/retro-adventure`);
    const outcome = await game.evaluate(driver).catch((e) => `failed: ${String(e).slice(0, 300)}`);
    check(outcome.endsWith('won'), `the Android driver plays the three practice levels to the end (${outcome})`);
    await game.screenshot({ path: join(SHOTS, 'practice-finished.png') });
    // #98: the finished run is one result, counted as the practice levels, never as the campaign.
    await game.goto(`${server.base}/stats/retro-adventure`);
    const practiceBadge = game.locator('[data-achievement="practice-levels"]');
    await practiceBadge.waitFor({ timeout: 15000 }).catch(() => undefined);
    check((await practiceBadge.getAttribute('data-earned')) === 'true', 'Statistics: the Practice levels achievement is earned');
    check((await game.locator('[data-achievement="finish-campaign"]').getAttribute('data-earned')) === 'false', 'Statistics: the practice levels never earn The end');
    const groups = await game.locator('[data-filter="mode"] option').allTextContents();
    check(groups.some((g) => g.startsWith('Practice levels')) && groups.some((g) => g.startsWith('Campaigns')), `Statistics: campaigns and the practice levels are separate groups (${groups.join(', ')})`);
    await game.screenshot({ path: join(SHOTS, 'statistics.png') });
    await player.close();
  }

  // 10. A controller (#89, IN-04/IN-05 in the browser): a fake Gamepad API, since Playwright
  // cannot emulate a real one; a physical controller is unverified (no device here).
  {
    const padInit = () => {
      const blank = () => Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
      window.__pads = [null, null, null, null];
      window.__pad = (index, down = [], axes = [0, 0, 0, 0], id = 'Fake pad (STANDARD GAMEPAD)') => {
        const buttons = blank();
        for (const b of down) buttons[b] = { pressed: true, value: 1 };
        window.__pads[index] = { index, id, mapping: 'standard', connected: true, buttons, axes, timestamp: performance.now() };
        window.dispatchEvent(new Event('gamepadconnected'));
      };
      window.__unplug = (index) => {
        window.__pads[index] = null;
        window.dispatchEvent(new Event('gamepaddisconnected'));
      };
      Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => window.__pads });
    };
    const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await signInDevice(desk, server.base);
    await desk.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname.startsWith('/api')) {
        offsite.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    await desk.addInitScript(padInit);
    const g = await desk.newPage();
    g.on('pageerror', (e) => errors.push(String(e)));
    const pad = (down = [], axes) => g.evaluate(([d, a]) => window.__pad(0, d, a), [down, axes]);
    const settle = () => g.waitForTimeout(150);
    const heroAction = () => g.locator('[data-adventure-stage]').getAttribute('data-hero-action');
    const heroX = async () => JSON.parse((await g.locator('[data-adventure-stage]').getAttribute('data-hero')) || '{}').x ?? null;

    await g.goto(`${server.base}/play/retro-adventure`);
    await g.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await g.waitForFunction(() => document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero-action') === 'stand', undefined, { timeout: 30000 });
    await pad();
    await settle();
    const x0 = await heroX();
    await pad([15]); // D-pad right held
    const ran = await g.waitForFunction(() => /run/.test(document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero-action') ?? ''), undefined, { timeout: 5000 }).then(() => true, () => false);
    await g.waitForTimeout(600);
    await pad([]);
    await g.waitForTimeout(600);
    check(ran && (await heroX()) > x0, `D-pad right on the controller runs the hero (x ${x0} → ${await heroX()})`);
    // The stick, with the dead zone: a small push does nothing, a full one moves.
    await pad([], [-0.3, 0, 0, 0]);
    await g.waitForTimeout(500);
    check(!/run|turn/.test((await heroAction()) ?? ''), `a stick push inside the dead zone does nothing (${await heroAction()})`);
    await pad([], [-1, 0, 0, 0]);
    check(await g.waitForFunction(() => /turn|run/.test(document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero-action') ?? ''), undefined, { timeout: 5000 }).then(() => true, () => false), 'a full stick push left turns or runs the hero');
    await pad([], [0, 0, 0, 0]);
    await g.waitForTimeout(800);

    // Start pauses; the D-pad and South move through the menu; Start resumes.
    const menu = g.getByRole('dialog', { name: 'Paused' });
    await pad([9]);
    check(await menu.waitFor({ timeout: 5000 }).then(() => true, () => false), 'Start pauses (the pause menu opens)');
    await pad([]);
    await settle();
    await pad([13]);
    await settle();
    await pad([]);
    await settle();
    check((await g.evaluate(() => document.activeElement?.textContent?.trim())) === 'Controls', `D-pad down moves the focus to Controls (${await g.evaluate(() => document.activeElement?.textContent?.trim())})`);
    await pad([0]);
    await settle();
    await pad([]);
    await settle();
    const padStatus = menu.locator('[data-pad-status]');
    check(await padStatus.waitFor({ timeout: 5000 }).then(() => true, () => false), 'South opens Controls, which shows the controller section');
    check((await padStatus.textContent()) === 'Connected: Fake pad (STANDARD GAMEPAD)', `the controller's name and status are shown (${await padStatus.textContent()})`);
    await g.screenshot({ path: join(SHOTS, 'gamepad-pause-controls.png') });
    await pad([9]);
    await settle();
    await pad([]);
    check(await menu.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'Start in the menu resumes');

    // Unplugging pauses; plugging back in and Start resumes.
    await g.waitForTimeout(500);
    await pad([14]);
    await g.waitForTimeout(400);
    await g.evaluate(() => window.__unplug(0));
    check(await menu.waitFor({ timeout: 5000 }).then(() => true, () => false), 'unplugging the controller pauses the game');
    await pad([]);
    await settle();
    await pad([9]);
    await settle();
    await pad([]);
    check(await menu.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'after plugging back in, Start resumes');
    const stood = await g.waitForFunction(() => document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero-action') === 'stand', undefined, { timeout: 4000 }).then(() => true, () => false);
    check(stood, `the unplugged controller's held direction was let go (the hero stands: ${await heroAction()})`);

    // The game's page: remap Jump, and the controls test (no campaign).
    await g.goto(`${server.base}/games/retro-adventure`);
    await g.getByRole('button', { name: 'Retro Adventure settings' }).click();
    const sheet = g.getByRole('dialog', { name: 'Retro Adventure settings' });
    await sheet.waitFor({ timeout: 30000 });
    await pad([]);
    await sheet.locator('[data-pad-status="connected"]').waitFor({ timeout: 5000 });
    await sheet.getByRole('button', { name: /^Jump, climb, continue: .*Change$/ }).click();
    await pad([3]);
    await settle();
    await pad([]);
    check((await sheet.locator('[data-pad-notice]').textContent()) === 'Jump, climb, continue: Y / Triangle.', `Y is now Jump (${await sheet.locator('[data-pad-notice]').textContent()})`);
    await sheet.getByRole('button', { name: 'Test controls' }).click();
    await pad([3, 14]);
    const lit = await g.waitForFunction(() => ['up', 'left'].every((a) => document.querySelector(`[data-test-action="${a}"]`)?.getAttribute('data-on') === 'true'), undefined, { timeout: 5000 }).then(() => true, () => false);
    check(lit, 'the controls test lights Jump (the remapped Y) and Left together');
    check((await sheet.locator('[data-test-device]').textContent()) === 'Last input: Fake pad (STANDARD GAMEPAD)', `the controls test names the device (${await sheet.locator('[data-test-device]').textContent()})`);
    await sheet.locator('[data-controls-test-area]').focus();
    await g.keyboard.down('ArrowRight');
    await g.waitForTimeout(200);
    check((await sheet.locator('[data-test-action="right"]').getAttribute('data-on')) === 'false' && (await sheet.locator('[data-test-action="left"]').getAttribute('data-on')) === 'false', 'keyboard right with controller left is neutral (neither lit)');
    await g.keyboard.up('ArrowRight');
    await pad([]);
    await g.waitForTimeout(200);
    await g.screenshot({ path: join(SHOTS, 'gamepad-controls-test.png') });
    await g.reload();
    await g.getByRole('button', { name: 'Retro Adventure settings' }).click();
    check(/Y \/ Triangle/.test((await g.locator('[data-pad-action="up"] button').textContent()) ?? ''), 'the remap is stored on the device');
    await desk.close();

    // Without the Gamepad API: the settings say so; touch and keys go on.
    const bare = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await signInDevice(bare, server.base);
    await bare.route('**/*', (route) => (new URL(route.request().url()).origin !== origin ? (offsite.push(route.request().url()), route.abort()) : route.continue()));
    await bare.addInitScript(() => {
      delete Navigator.prototype.getGamepads;
    });
    const b = await bare.newPage();
    b.on('pageerror', (e) => errors.push(String(e)));
    await b.goto(`${server.base}/games/retro-adventure`);
    await b.getByRole('button', { name: 'Retro Adventure settings' }).click();
    // The settings read the device's support after they open: wait for it rather than read the first render.
    const unsupported = await b.locator('[data-pad-status="unsupported"]').waitFor({ timeout: 5000 }).then(() => true, () => false);
    check(unsupported, `without the Gamepad API the settings say controllers cannot be used here (${await b.locator('[data-pad-status]').getAttribute('data-pad-status')})`);
    await b.goto(`${server.base}/play/retro-adventure`);
    check(await b.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 }).then(() => true, () => false), 'and the game still starts');
    await bare.close();
  }

  // 11. The active clock (#90, TIME-01). Frames are paced by an init script at a chosen rate,
  // so the measurement does not depend on the virtual display's own refresh.
  {
    const pace = (hz) => {
      // One frame queue, as a display: every callback asked for runs in the next frame, and
      // a frame comes every 1000/hz ms (counted once, however many callers there are).
      let queue = new Map();
      let next = 1;
      window.__frames = 0;
      setInterval(() => {
        if (queue.size === 0) return;
        const due = queue;
        queue = new Map();
        window.__frames += 1;
        const now = performance.now();
        for (const cb of due.values()) cb(now);
      }, 1000 / hz);
      window.requestAnimationFrame = (cb) => {
        queue.set(next, cb);
        return next++;
      };
      window.cancelAnimationFrame = (id) => queue.delete(id);
    };
    const clockOf = (p) => p.locator('[data-adventure-stage]').getAttribute('data-clock-ms').then((v) => Number(v ?? 0));
    const rates = {};
    let player;
    let pg;
    for (const hz of [30, 120]) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
      await signInDevice(ctx, server.base);
      await ctx.route('**/*', (route) => (new URL(route.request().url()).origin !== origin ? (offsite.push(route.request().url()), route.abort()) : route.continue()));
      await ctx.addInitScript(pace, hz);
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(String(e)));
      await p.goto(`${server.base}/play/retro-adventure`);
      await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
      await p.waitForFunction(() => Number(document.querySelector('[data-adventure-stage]')?.getAttribute('data-clock-ms') ?? 0) > 0, null, { timeout: 30000 });
      const a = await p.evaluate(() => [Number(document.querySelector('[data-adventure-stage]').getAttribute('data-clock-ms')), performance.now(), window.__frames]);
      await p.waitForTimeout(5000);
      const b = await p.evaluate(() => [Number(document.querySelector('[data-adventure-stage]').getAttribute('data-clock-ms')), performance.now(), window.__frames]);
      const wall = b[1] - a[1];
      rates[hz] = { clock: (b[0] - a[0]) / wall, fps: ((b[2] - a[2]) * 1000) / wall };
      console.log(`     ${hz} Hz pacing: ${rates[hz].fps.toFixed(1)} frames/s, clock ${(rates[hz].clock * 1000).toFixed(0)} ms per wall second`);
      if (hz === 30) {
        player = ctx;
        pg = p;
      } else await ctx.close();
    }
    // A software-rendered container draws at most about 65 frames a second, so "120 Hz" is as
    // fast as it can go; a real 120 Hz display is unverified here. The two runs must still
    // differ by at least 1.6 times in frames drawn for the comparison to mean anything.
    check(rates[120].fps > 1.6 * rates[30].fps, `the two runs really render at different rates (${rates[30].fps.toFixed(0)} and ${rates[120].fps.toFixed(0)} frames/s)`);
    const steady = (r) => r.clock > 0.85 && r.clock < 1.1;
    check(steady(rates[30]) && steady(rates[120]) && Math.abs(rates[30].clock - rates[120].clock) < 0.1, `the clock advances one second per second of play at both frame rates (${(rates[30].clock * 1000).toFixed(0)} and ${(rates[120].clock * 1000).toFixed(0)} ms/s: the 80 ms world cadence)`);

    // Hidden: the game pauses and the clock stops; it goes on from the same value on Resume.
    const before = await clockOf(pg);
    await pg.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const menu = pg.locator('[data-pause-menu]');
    check(await menu.waitFor({ timeout: 5000 }).then(() => true, () => false), 'hiding the page pauses the game');
    await pg.waitForTimeout(3000);
    await pg.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await pg.getByRole('button', { name: 'Resume' }).click();
    await pg.waitForTimeout(400);
    const after = await clockOf(pg);
    check(after >= before && after - before < 1000, `three seconds hidden cost no campaign time (${before} → ${after} ms)`);

    // Pause, then reload: the campaign resumes with its time, never from zero.
    await pg.waitForTimeout(2000);
    await pg.locator('[data-adventure-stage]').focus();
    await pg.keyboard.press('Escape');
    await menu.waitFor({ timeout: 5000 });
    await pg.waitForTimeout(600);
    const paused = await clockOf(pg);
    await pg.reload();
    await pg.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await pg.waitForFunction(() => Number(document.querySelector('[data-adventure-stage]')?.getAttribute('data-clock-ms') ?? 0) > 0, null, { timeout: 30000 });
    const reloaded = await clockOf(pg);
    check(paused > 2000 && reloaded >= paused && reloaded - paused < 1500, `a reload resumes the clock where the pause left it (${paused} → ${reloaded} ms): no refill`);
    await pg.screenshot({ path: join(SHOTS, 'clock-resumed.png') });
    await player.close();
  }

  // 12. Saves (#91). IndexedDB writes are counted by an init script (IDBObjectStore put/add).
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await signInDevice(ctx, server.base);
    await ctx.route('**/*', (route) => (new URL(route.request().url()).origin !== origin ? (offsite.push(route.request().url()), route.abort()) : route.continue()));
    await ctx.addInitScript(() => {
      window.__writes = 0;
      for (const name of ['put', 'add']) {
        const original = IDBObjectStore.prototype[name];
        IDBObjectStore.prototype[name] = function (...args) {
          if (this.name === 'sessions') window.__writes += 1;
          return original.apply(this, args);
        };
      }
    });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    const hero = async () => JSON.parse((await p.locator('[data-adventure-stage]').getAttribute('data-hero')) || '{}');
    await p.goto(`${server.base}/play/retro-adventure?mode=classic`);
    await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await p.waitForFunction(() => Number(document.querySelector('[data-adventure-stage]')?.getAttribute('data-clock-ms') ?? 0) > 0, null, { timeout: 30000 });
    const w0 = await p.evaluate(() => window.__writes);
    await p.waitForTimeout(10000);
    const w1 = await p.evaluate(() => window.__writes);
    check(w1 - w0 <= 6, `ten seconds of play write the campaign ${w1 - w0} times (the 5 s clock save), never per frame`);

    // Level 1: run right to the exit stairs of the Practice pack's training room, then climb.
    await p.locator('[data-adventure-stage]').focus();
    await p.keyboard.down('ArrowRight');
    await p
      .waitForFunction(() => {
        const h = JSON.parse(document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '{}');
        return h.room === 2 && h.x >= 7;
      }, null, { timeout: 30000 })
      .catch(() => undefined);
    await p.keyboard.up('ArrowRight');
    await p.waitForTimeout(500);
    await p.keyboard.down('ArrowUp');
    await p.waitForTimeout(600);
    await p.keyboard.up('ArrowUp');
    const reached = await p.waitForFunction(() => JSON.parse(document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '{}').level === 2, null, { timeout: 30000 }).then(() => true, () => false);
    check(reached, 'running right and climbing the stairs completes level 1');
    await p.waitForTimeout(300);
    // A reload with no pause and no exit: the save made at the level change is what comes back.
    await p.reload();
    await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
    await p.waitForFunction(() => (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '', null, { timeout: 30000 });
    const back = await hero();
    check(back.level === 2 && back.room !== undefined, `a reload resumes at the start of level 2 (${JSON.stringify(back)})`);

    await p.locator('[data-adventure-stage]').focus();
    await p.keyboard.press('Escape');
    const status = p.locator('[data-pause-menu] [data-save-status]');
    check(await status.waitFor({ timeout: 5000 }).then(() => true, () => false), 'the pause menu says whether the campaign is saved');
    await p.waitForFunction(() => document.querySelector('[data-pause-menu] [data-save-status]')?.getAttribute('data-save-status') === 'saved', null, { timeout: 5000 }).catch(() => undefined);
    check((await status.getAttribute('data-save-status')) === 'saved' && /beginning of this level/.test(await status.textContent()), 'it says Saved, and that Continue starts at the beginning of the level');
    await p.getByRole('button', { name: 'Save and exit' }).click();
    await p.waitForURL((url) => url.pathname === '/', { timeout: 10000 });
    const resumeLine = p.getByRole('article', { name: 'Retro Adventure' }).or(p.locator('li', { hasText: 'Resume from start of level' })).first();
    await p.locator('li', { hasText: 'Retro Adventure' }).first().waitFor({ timeout: 10000 });
    const line = await p.locator('li', { hasText: 'Resume from start of level' }).first().textContent().catch(() => '');
    check(/Classic · Level 2 · \d+:\d\d · Resume from start of level/.test(line ?? ''), `Save and exit returns to the library, whose Resume line says where it starts (${(line ?? '').trim()})`);
    void resumeLine;
    const writesBeforeTamper = await p.evaluate(() => window.__writes);

    // The same campaign, as if it had been played with other game files: kept, never played.
    const tampered = await p.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open('ludexa');
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('sessions', 'readwrite');
            const store = tx.objectStore('sessions');
            let changed = 0;
            store.openCursor().onsuccess = (event) => {
              const cursor = event.target.result;
              if (!cursor) return;
              const row = cursor.value;
              if (row.gameId === 'retro-adventure' && row.status === 'active') {
                // The session keeps its state as JSON text: the host's envelope around the game's state.
                const envelope = JSON.parse(row.stateJson);
                envelope.game = { ...envelope.game, contentPackId: 'player-pack', contentVersion: '2.0.0' };
                row.stateJson = JSON.stringify(envelope);
                cursor.update(row);
                changed += 1;
              }
              cursor.continue();
            };
            tx.oncomplete = () => {
              db.close();
              resolve(changed);
            };
          };
          open.onerror = () => resolve(-1);
        }),
    );
    check(tampered === 1, `one saved campaign to mark as made with other files (${tampered})`);
    await p.goto(`${server.base}/play/retro-adventure?mode=classic`);
    const needs = p.locator('[data-needs-content]');
    check(await needs.waitFor({ timeout: 30000 }).then(() => true, () => false), 'a campaign made with other game files is not played with these');
    check(/player-pack/.test(await needs.textContent()) && /2\.0\.0/.test(await needs.textContent()) && /kept/.test(await needs.textContent()), 'it names the files it needs and says the save is kept');
    check((await p.locator('[data-adventure-stage] canvas').count()) === 0, 'and no engine runs for it');
    await p.waitForTimeout(1500);
    const kept = await p.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open('ludexa');
          open.onsuccess = () => {
            const req = open.result.transaction('sessions').objectStore('sessions').getAll();
            req.onsuccess = () => {
              const rows = req.result.filter((r) => r.gameId === 'retro-adventure' && r.status === 'active');
              open.result.close();
              resolve(rows.map((r) => JSON.parse(r.stateJson).game).map((g) => `${g.contentPackId}:${g.level}`));
            };
          };
        }),
    );
    check(JSON.stringify(kept) === JSON.stringify(['player-pack:2']), `the save is unchanged on the device (${JSON.stringify(kept)}, ${writesBeforeTamper} writes before)`);
    await p.screenshot({ path: join(SHOTS, 'needs-content.png') });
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
  console.error(`\nRetro Adventure library e2e: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nRetro Adventure library e2e: all checks passed.');
