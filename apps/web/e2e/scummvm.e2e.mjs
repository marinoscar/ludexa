// Classic Adventures (#171, epic #168) end to end against the REAL API and PostgreSQL, in a real
// headful Chromium, with the production web server's Content Security Policy:
//
//   1. The owner uploads ScummVM's .zip of Lure of the Temptress; the API builds the pack.
//   2. Player A's device gets the pack by itself; the card says the adventure is ready offline.
//   3. ScummVM starts the game in its frame, fills the play area and draws moving pictures.
//   4. The game's own Save (Menu, a slot, a name) is kept when the player exits.
//   5. Continue starts the engine from that save.
//   6. Offline, the game starts again; nothing is fetched from another host.
//   7. With a policy that refuses WebAssembly (the platform's until EnterpriseAppBase #1252),
//      the card says the server needs an update.
//
// Lure of the Temptress (freeware, free to share with its licence) is named by LURE_ZIP: the
// workflow downloads ScummVM's copy and checks the sha256. Headful only (AGENTS.md).
//
//   LURE_ZIP=…/lure-1.1.zip npm run e2e:scummvm --workspace=web
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFakeS3 } from './fake-s3.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = resolve(WEB, '../api');
const ROOT = resolve(WEB, '../..');
const SHOTS = join(WEB, 'e2e', 'results', 'scummvm');
mkdirSync(SHOTS, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const WEB_PORT = Number(process.env.WEB_PORT ?? 5317);
const API_PORT = Number(process.env.API_PORT ?? 3000);
const BASE = `http://localhost:${WEB_PORT}`;
const RUN = `${Date.now()}`;
const OWNER = `owner-${RUN}@example.test`;
const PLAYER = `player-a-${RUN}@example.test`;
const BUCKET = 'ludexa-e2e';

const failures = [];
const results = {};
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

async function shot(page, name) {
  try {
    await page.screenshot({ path: join(SHOTS, name), fullPage: true });
  } catch (error) {
    console.log(`  (screenshot ${name} skipped: ${String(error?.message ?? error).split('\n')[0]})`);
  }
}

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

async function apiSignIn(email, role) {
  const res = await fetch(`http://localhost:${API_PORT}/api/auth/test/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, role }),
    redirect: 'manual',
  });
  const token = new URL(res.headers.get('location') ?? 'http://x/').searchParams.get('token');
  if (!token) throw new Error(`test sign-in failed for ${email} (${res.status})`);
  return token;
}

async function call(token, method, path, body) {
  const res = await fetch(`http://localhost:${API_PORT}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, json: type.includes('json') && bytes.length ? JSON.parse(bytes.toString('utf8')) : undefined };
}


if (!process.env.LURE_ZIP) throw new Error('LURE_ZIP names lure-1.1.zip (ScummVM\'s freeware download)');
const LURE = readFileSync(process.env.LURE_ZIP);
const POLICY = (wasm) => `default-src 'self'; script-src 'self'${wasm ? " 'wasm-unsafe-eval'" : ''}; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'`;

async function upload(owner, zip) {
  const form = new FormData();
  form.append('typeId', 'scummvm');
  form.append('file', new Blob([zip], { type: 'application/zip' }), 'lure-1.1.zip');
  const res = await fetch(`http://localhost:${API_PORT}/api/admin/game-packs/upload`, { method: 'POST', headers: { authorization: `Bearer ${owner}` }, body: form });
  return { status: res.status, json: await res.json().catch(() => undefined) };
}

async function readyPack(player) {
  for (let i = 0; i < 600; i += 1) {
    const pack = ((await call(player, 'GET', '/game-packs')).json?.data?.packs ?? []).find((p) => p.typeId === 'scummvm');
    if (pack) return pack;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('the pack did not reach Ready');
}

/** A browser whose pages carry the given policy, as the production web server sends it. */
async function device(browser, wasm, errors, remote) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  await context.route(`${BASE}/**`, async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': POLICY(wasm) } });
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`  console ${m.type()}: ${m.text().slice(0, 200)}`); });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.hostname !== 'localhost' && url.protocol !== 'data:' && url.protocol !== 'blob:') remote.push(request.url());
  });
  await page.goto(`${BASE}/`);
  await page.getByRole('heading', { name: 'Sign in to play' }).waitFor({ timeout: 30000 });
  await context.request.post(`${BASE}/api/auth/test/login`, { data: { email: PLAYER, role: 'viewer' }, maxRedirects: 0 });
  await page.getByRole('link', { name: 'Sign in' }).click();
  return { context, page };
}

const card = (page) => page.locator('article[data-game-id="scummvm"]');
const frame = (page) => page.locator('[data-scummvm-screen]');

/** A picture of the engine's frame: a black or frozen screen compresses to a few KB and never changes. */
const picture = (page) => frame(page).screenshot({ type: 'png' });

/** Whether the engine draws a real picture, and keeps drawing (two pictures, apart, differ). */
async function drawsMovingPictures(page) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const a = await picture(page);
    await page.waitForTimeout(700);
    const b = await picture(page);
    if (a.length > 20000 && b.length > 20000 && !a.equals(b)) return true;
  }
  return false;
}

const GAME = /Lure of the Temptress/;

async function startGame(page, which = 'first') {
  const pick = page.getByRole('button', { name: GAME });
  await (which === 'fresh' ? page.getByRole('button', { name: 'New game (your saves stay)' }) : pick).click();
  await page.locator('[data-scummvm-running="started"]').waitFor({ timeout: 90000 }).catch(async (error) => {
    await shot(page, 'not-started.png');
    throw error;
  });
}

/** The save slot the engine was started from (-1: none), as the player page records it. */
const startedSlot = (page) => frame(page).evaluate((f) => f.contentDocument?.body?.getAttribute('data-save-slot') ?? null);

/**
 * A point of the game's 320×200 screen, on the page. ScummVM shows it at 4:3 (aspect
 * correction on), as large as fits the frame, centred.
 */
async function at(page, x, y) {
  const box = await frame(page).boundingBox();
  const scale = Math.min(box.width / 320, box.height / 240);
  const left = box.x + (box.width - 320 * scale) / 2;
  const top = box.y + (box.height - 240 * scale) / 2;
  return { x: left + x * scale, y: top + y * 1.2 * scale };
}

async function run(browser) {
  const owner = await apiSignIn(OWNER, 'admin');
  const storage = await call(owner, 'PUT', '/admin/storage-config', {
    provider: 's3compatible', bucket: BUCKET, region: 'us-east-1', endpoint: s3.endpoint,
    accessKeyId: 'e2e-access', secretAccessKey: 'e2e-secret-not-real', forcePathStyle: true,
  });
  check(storage.status === 200, `object storage is set up (${storage.status})`);
  for (const pack of (await call(owner, 'GET', '/admin/game-packs')).json?.data?.packs ?? []) await call(owner, 'DELETE', `/admin/game-packs/${pack.id}`);
  check((await call(owner, 'POST', '/allowlist', { email: PLAYER })).status === 201, 'the owner invites Player A');
  const playerToken = await apiSignIn(PLAYER, 'viewer');

  // 1. The owner uploads ScummVM's Lure of the Temptress .zip as it is; the server builds the pack.
  const up = await upload(owner, LURE);
  check(up.status >= 200 && up.status < 300, `the owner uploads the Lure of the Temptress .zip (${up.status}${up.status >= 300 ? ` ${JSON.stringify(up.json)}` : ''})`);
  if (up.status >= 300) console.error(api.log.filter((l) => /ERROR|rror:/.test(l)).slice(-10).join(''));
  const built = await readyPack(playerToken);
  check(built.version === 1, `the server built the pack (${built.sha256.slice(0, 12)}…)`);

  // 2. The device gets the pack by itself; the card is ready.
  const errors = [];
  const remote = [];
  const { context, page } = await device(browser, true, errors, remote);
  await card(page).getByText('Lure of the Temptress · Ready offline on this device').waitFor({ timeout: 120000 });
  check(true, 'the card says Lure of the Temptress is ready offline');
  await shot(page, '1-library.png');

  // 3. The engine starts the game in its frame, fills the play area and draws.
  await page.goto(`${BASE}/play/scummvm`);
  await page.getByText('Choose an adventure.', { exact: false }).waitFor({ timeout: 30000 });
  await startGame(page);
  check(await startedSlot(page) === '-1', 'a new game starts from no save');
  check(await drawsMovingPictures(page), 'ScummVM starts Lure of the Temptress and draws moving pictures');
  const box = await frame(page).boundingBox();
  check(!!box && box.width >= 1200 && box.height >= 600, `the game fills the play area (${Math.round(box?.width ?? 0)}×${Math.round(box?.height ?? 0)})`);
  await shot(page, '2-started.png');

  // 4. Past the introduction, the game's own Save: Menu opens its save screen, a slot, a name.
  const middle = await at(page, 160, 100);
  await page.mouse.click(middle.x, middle.y);
  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(5000);
  }
  await shot(page, '3-playing.png');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.waitForTimeout(3000);
  const slot = await at(page, 157, 57);
  await page.mouse.move(slot.x, slot.y, { steps: 8 });
  await page.waitForTimeout(600);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(800);
  await page.keyboard.type('e2e', { delay: 120 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(4000);
  await shot(page, '4-saved-in-game.png');
  await page.getByRole('button', { name: 'Exit' }).click();
  const again = page.getByRole('button', { name: GAME }).getByText('Continue from your last save');
  await again.waitFor({ timeout: 15000 }).catch(() => undefined);
  check(await again.isVisible(), 'the game’s own Save is kept when the player exits');
  await shot(page, '5-exit.png');

  // 5. Continue starts the engine from that save.
  await startGame(page);
  check(await startedSlot(page) === '1', `Continue starts from the save (slot ${await startedSlot(page)})`);
  check(await drawsMovingPictures(page), 'the saved game draws');
  await shot(page, '6-continued.png');
  await page.getByRole('button', { name: 'Exit' }).click();
  await page.getByText('Choose an adventure.', { exact: false }).waitFor({ timeout: 15000 });

  // 6. Offline, it plays again; nothing remote.
  await context.setOffline(true);
  await page.goto(`${BASE}/play/scummvm`).catch(() => undefined);
  await page.getByText('Choose an adventure.', { exact: false }).waitFor({ timeout: 30000 }).catch(async (error) => {
    await shot(page, 'offline-not-listed.png');
    throw error;
  });
  await startGame(page);
  check(await drawsMovingPictures(page), 'offline, the game starts again');
  await shot(page, '7-offline.png');
  await page.getByRole('button', { name: 'Exit' }).click();
  await context.setOffline(false);
  check(remote.length === 0, `nothing is fetched from another host (${remote.join(', ')})`);

  // 7. A server that does not allow WebAssembly yet: the card says why.
  const blocked = await device(browser, false, errors, remote);
  await card(blocked.page).getByText(/cannot run them yet: your server needs an update/).waitFor({ timeout: 120000 });
  check(true, 'without WebAssembly the card says the server needs an update');
  await shot(blocked.page, '8-no-wasm.png');
  await blocked.context.close();

  check(errors.length === 0, `no page error (${errors.join('; ')})`);
  Object.assign(results, { pack: built.sha256 });
  await context.close();
}

const s3 = await startFakeS3(BUCKET);
// The API, with Git archive addresses under github.com/example-org read from the local test Git
// server (e2e/api-git-fixture.cjs); every other address keeps the production egress guard.
const api = start('node', [join(WEB, 'e2e/api-git-fixture.cjs')], {
  cwd: API,
  env: {
    ...process.env,
    PORT: String(API_PORT),
    GIT_FIXTURE_ORIGIN: 'http://127.0.0.1:9',
    APP_URL: BASE,
    NODE_ENV: process.env.NODE_ENV ?? 'development',
    SECRETS_ENCRYPTION_KEY: process.env.SECRETS_ENCRYPTION_KEY || Buffer.alloc(32, 9).toString('base64'),
  },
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
  console.error(api.log.slice(-40).join(''));
} finally {
  await browser?.close();
  web.stop();
  api.stop();
  await s3.close();
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ ...results, failures }, null, 2)}\n`);
}
console.log(failures.length === 0 ? `\nscummvm e2e: all checks passed (screenshots in ${SHOTS})` : `\nscummvm e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
