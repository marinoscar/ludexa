// The whole "invited players only" path (epic #134, #142), end to end against
// the REAL API and PostgreSQL, in a real headful Chromium:
//
//   1. The owner invites Player A (the allowlist, through the admin API).
//   2. Device 1: the sign-in screen; Player A signs in (the API's test sign-in,
//      which sets the same refresh cookie Google's callback does); the library
//      opens; a game is played and backed up.
//   3. Device 1 goes offline: another game plays to the end, with nothing in
//      front of it; back online, it is backed up.
//   4. The owner deactivates Player A. Device 1, online: the game in progress
//      is never interrupted, and the next library visit asks to sign in again.
//      Nothing on the device is deleted.
//   5. The owner reactivates Player A. Device 2 signs in: Player A's games,
//      stats and progress come down before the library opens.
//
// Needs: the web build (`npm run build --workspace=web`), the API build
// (`npm run build --workspace=api`), a migrated and seeded PostgreSQL, and the
// API's environment (the CI `env:` block). The API is started here.
//
//   npm run e2e:players --workspace=web     # = xvfb-run -a node e2e/players.e2e.mjs
//
// Headful only (AGENTS.md). Invented addresses only (`@example.test`).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = resolve(WEB, '../api');
const SHOTS = join(WEB, 'e2e', 'results', 'players');

/**
 * Evidence only: a screenshot that fails (CI's virtual display sometimes refuses a capture)
 * is logged and the run goes on; the checks decide pass or fail.
 */
async function shot(target, name) {
  try {
    await target.screenshot({ path: join(SHOTS, name) });
  } catch (error) {
    console.log(`  (screenshot ${name} skipped: ${String(error?.message ?? error).split('\n')[0]})`);
  }
}

mkdirSync(SHOTS, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const WEB_PORT = Number(process.env.WEB_PORT ?? 5314);
const API_PORT = Number(process.env.API_PORT ?? 3000);
const BASE = `http://localhost:${WEB_PORT}`;
const RUN = `${Date.now()}`;
const OWNER = `owner-${RUN}@example.test`;
const PLAYER = `player-a-${RUN}@example.test`;

const failures = [];
const results = {};
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

async function waitFor(url, what, child) {
  for (let i = 0; i < 300; i += 1) {
    if (child?.exitCode != null) throw new Error(`${what} exited with ${child.exitCode}`);
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${what} did not start (${url})`);
}

function start(command, args, options, what) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const log = [];
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  return { child, log, stop: () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ } }, what };
}

/** The API's test sign-in (non-production only): the redirect carries the access token, the cookie the refresh token. */
async function apiSignIn(email, role) {
  const res = await fetch(`http://localhost:${API_PORT}/api/auth/test/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, role }),
    redirect: 'manual',
  });
  const token = new URL(res.headers.get('location') ?? 'http://x/').searchParams.get('token');
  if (!token) throw new Error(`test sign-in failed for ${email} (${res.status} ${res.headers.get('location')})`);
  return token;
}

async function admin(token, method, path, body) {
  const res = await fetch(`http://localhost:${API_PORT}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}

/** Signs a browser context in as `email`: the refresh cookie lands in the context, as after Google's callback. */
async function signInContext(context, email) {
  const res = await context.request.post(`${BASE}/api/auth/test/login`, { data: { email, role: 'viewer' }, maxRedirects: 0 });
  if (res.status() !== 302) throw new Error(`browser sign-in failed (${res.status()})`);
}

async function playToEnd(page) {
  for (let i = 0; i < 20; i += 1) {
    if (await page.getByRole('button', { name: 'Play again' }).isVisible()) return true;
    await page.getByRole('button', { name: 'Take' }).click();
    await page.waitForTimeout(50);
  }
  return page.getByRole('button', { name: 'Play again' }).isVisible();
}

async function finishedGames(page) {
  await page.goto(`${BASE}/stats`);
  // The page shows 0 until it has read the profile's results: read the figure only after that.
  await page.locator('[data-stats-loaded="true"]').waitFor({ timeout: 10000 });
  const games = page.getByText('Games finished').locator('..');
  await games.waitFor({ timeout: 10000 });
  return Number(((await games.textContent()) ?? '').replace(/\D+/g, ' ').trim().split(' ')[0] ?? NaN);
}

/** Waits until a sync push answered 200 after `since` (the backup of what was just played). */
async function backedUp(page, pushes, since, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pushes.some((p) => p.at > since && p.status === 200)) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

async function run(browser) {
  // 1. The owner invites Player A.
  const ownerToken = await apiSignIn(OWNER, 'admin');
  const invited = await admin(ownerToken, 'POST', '/allowlist', { email: PLAYER });
  check(invited.status === 201, `the owner invites Player A (${invited.status})`);

  // 2. Device 1: the sign-in screen, then the library.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await phone.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const pushes = [];
  page.on('response', (res) => {
    if (new URL(res.url()).pathname === '/api/sync/push') pushes.push({ at: Date.now(), status: res.status() });
  });

  await page.goto(`${BASE}/`);
  await page.getByRole('heading', { name: 'Sign in to play' }).waitFor({ timeout: 30000 });
  check((await page.locator('[data-game-id]').count()) === 0, 'device 1 before signing in: only the sign-in screen');
  await shot(page, '1-sign-in-required.png');

  await signInContext(phone, PLAYER);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('article', { name: 'Tally' }).waitFor({ timeout: 30000 });
  check(new URL(page.url()).pathname === '/', `device 1 signed in: the library (${new URL(page.url()).pathname})`);
  await shot(page, '2-library.png');

  let since = Date.now();
  await page.goto(`${BASE}/play/test-game`);
  check(await playToEnd(page), 'device 1 plays a game to the end');
  check(await backedUp(page, pushes, since), 'the finished game is backed up to the server');

  // 3. Offline: another game, with nothing in front of it; backed up once online again.
  await phone.setOffline(true);
  await page.getByRole('button', { name: 'Play again' }).click();
  check(await playToEnd(page), 'device 1 offline: a second game plays to the end');
  check((await page.getByRole('dialog').count()) === 0, 'offline: no dialog in front of the game');
  check((await page.locator('[data-sign-in-required]').count()) === 0, 'offline: no sign-in screen');
  await shot(page, '3-offline-game.png');
  since = Date.now();
  await phone.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const synced = await backedUp(page, pushes, since, 60000);
  check(synced, 'back online: the offline game is backed up');
  const device1Games = await finishedGames(page);
  check(device1Games === 2, `device 1 shows 2 games finished (${device1Games})`);

  // 4. The owner deactivates Player A: a game in progress keeps playing; the library locks.
  const found = await admin(ownerToken, 'GET', `/users?search=${encodeURIComponent(PLAYER)}`);
  const userId = found.json?.data?.items?.[0]?.id ?? found.json?.data?.[0]?.id;
  check(typeof userId === 'string', 'the owner finds Player A on the Users page');
  const off = await admin(ownerToken, 'PATCH', `/users/${userId}`, { isActive: false });
  check(off.status === 200, `the owner deactivates Player A (${off.status})`);

  await page.goto(`${BASE}/play/test-game`);
  const lockedPlay = await playToEnd(page);
  check(lockedPlay, 'deactivated, online: the game in progress still plays to the end');
  check((await page.locator('[data-sign-in-required]').count()) === 0, 'deactivated: no sign-in screen in front of the game');
  await page.goto(`${BASE}/`);
  const locked = await page
    .getByRole('heading', { name: 'Sign in again to keep playing' })
    .waitFor({ timeout: 30000 })
    .then(() => true, () => false);
  check(locked, 'deactivated: the next library visit asks to sign in again');
  await shot(page, '4-locked.png');
  const kept = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('ludexa');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const count = req.result.transaction('results').objectStore('results').count();
          count.onsuccess = () => resolve(count.result);
        };
      }),
  );
  check(kept >= 3, `deactivated: every game stays on device 1 (${kept} results)`);

  // 5. Reactivated: device 2 signs in and gets Player A's progress.
  const on = await admin(ownerToken, 'PATCH', `/users/${userId}`, { isActive: true });
  check(on.status === 200, `the owner reactivates Player A (${on.status})`);
  const laptop = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page2 = await laptop.newPage();
  page2.on('pageerror', (error) => errors.push(String(error)));
  // Evidence for a failure below: device 2's API calls and console, printed only if a check fails.
  const trail = [];
  page2.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/api/')) trail.push(`${response.request().method()} ${url.pathname} ${response.status()}`);
  });
  page2.on('console', (message) => trail.push(`console.${message.type()}: ${message.text().slice(0, 200)}`));
  await page2.goto(`${BASE}/`);
  await page2.getByRole('heading', { name: 'Sign in to play' }).waitFor({ timeout: 30000 });
  await signInContext(laptop, PLAYER);
  await page2.getByRole('link', { name: 'Sign in' }).click();
  await page2.getByRole('article', { name: 'Tally' }).waitFor({ timeout: 60000 });
  check(new URL(page2.url()).pathname === '/', 'device 2 signed in: the library');
  const device2Games = await finishedGames(page2);
  check(device2Games >= 2, `device 2 has Player A's games from device 1 (${device2Games} finished)`);
  if (device2Games < 2 || process.env.PLAYERS_E2E_TRAIL === "1") {
    const local = await page2.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('ludexa');
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['profiles', 'results', 'syncMeta', 'settings'].filter((n) => db.objectStoreNames.contains(n)));
            const out = {};
            let left = tx.objectStoreNames.length;
            for (const name of tx.objectStoreNames) {
              const all = tx.objectStore(name).getAll();
              all.onsuccess = () => {
                out[name] = name === 'results' ? all.result.map((r) => r.profileId) : all.result;
                if ((left -= 1) === 0) resolve(JSON.stringify(out).slice(0, 4000));
              };
            }
          };
        }),
    );
    console.log(`  device 2 trail:\n    ${trail.join('\n    ')}\n  device 2 local data: ${local}`);
  }
  await shot(page2, '5-device-2-stats.png');

  check(errors.length === 0, `no page error (${errors.join('; ')})`);
  Object.assign(results, { device1Games, device2Games, kept, pushes: pushes.length });
  await phone.close();
  await laptop.close();
}

const api = start('node', ['dist/main.js'], {
  cwd: API,
  env: { ...process.env, PORT: String(API_PORT), APP_URL: BASE, NODE_ENV: process.env.NODE_ENV ?? 'development' },
}, 'the API');
const web = start('npx', ['vite', 'preview', '--port', String(WEB_PORT), '--strictPort'], {
  cwd: WEB,
  env: { ...process.env, VITE_API_PROXY_TARGET: `http://localhost:${API_PORT}` },
}, 'vite preview');
let browser;
try {
  await waitFor(`http://localhost:${API_PORT}/api/health/live`, 'the API', api.child);
  await waitFor(BASE, 'vite preview', web.child);
  // Headful, always (AGENTS.md: never a headless browser). Under CI or a container, run it in xvfb-run.
  browser = await chromium.launch({ headless: false });
  await run(browser);
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.error(error);
  console.error(api.log.slice(-30).join(''));
} finally {
  await browser?.close();
  web.stop();
  api.stop();
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ ...results, failures }, null, 2)}\n`);
}
console.log(failures.length === 0 ? `\nplayers e2e: all checks passed (screenshots in ${SHOTS})` : `\nplayers e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
