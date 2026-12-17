#!/usr/bin/env node
// Retro Adventure in the library (#82), end to end, in a real headful Chromium (never
// headless: AGENTS.md), against the Vite dev server:
//
//   npm run e2e:retro-adventure --workspace=web     # = xvfb-run -a node e2e/retro-adventure.e2e.mjs
//
// Every request off the dev server (and to /api) is refused and counted; the count must be 0.
// What it proves:
//  1. The library shows the card with its honest availability line ("Import your game files").
//  2. No Phaser or legacy-runtime code is requested before Play (the lazy chunk).
//  3. Play opens the game: Phaser and the runtime load and the practice level renders on a
//     canvas, with no error (movement is play.e2e.mjs's and #86's).
//  4. Back returns to the library; the game's canvas is gone, and the library still works.
// Screenshots go to SHOTS_DIR (default e2e/results/retro-adventure/).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  check((await line.textContent()) === 'Practice levels included · Import your game files', 'the card says the campaign needs the player’s files');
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
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1500);
  await page.keyboard.up('ArrowRight');
  await page.screenshot({ path: join(SHOTS, 'game.png') });
  check(!(await page.locator('[data-game="retro-adventure"] [role="alert"]').count()), 'the game started without an error');

  await page.goBack();
  await page.getByRole('article', { name: 'Retro Adventure' }).waitFor({ timeout: 30000 });
  check((await page.locator('[data-adventure-stage]').count()) === 0 && (await page.locator('canvas').count()) === 0, 'Back returns to the library and the game’s canvas is gone');
  await page.getByRole('article', { name: 'Solitaire' }).getByRole('link', { name: 'Play Solitaire' }).click();
  check(await page.waitForURL(/\/play\/solitaire/, { timeout: 30000 }).then(() => true, () => false), 'the library still opens another game');
  await page.screenshot({ path: join(SHOTS, 'solitaire-after.png') });

  check(errors.length === 0, `no page error (${errors.join(' | ') || 'none'})`);
  check(offsite.length === 0, `no request left the dev server (${offsite.join(', ') || 'none'})`);
} finally {
  await browser.close();
  server.stop();
}

if (failures.length > 0) {
  console.error(`\nRetro Adventure library e2e: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nRetro Adventure library e2e: all checks passed.');
