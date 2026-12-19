// DOS Games (#172, epic #168) end to end against the REAL API and PostgreSQL, in a real
// headful Chromium, with the production web server's Content Security Policy:
//
//   1. The owner uploads a .zip of DOS game folders; the API builds the DOS games pack.
//   2. Player A's device gets the pack by itself; the card says it is ready offline.
//   3. The game starts in DOSBox, keys reach it, it writes its save file, Save & exit keeps it.
//   4. Offline, the game starts again with its saved file; nothing is fetched from another host.
//   5. With a policy that refuses WebAssembly (the platform's until EnterpriseAppBase #1252),
//      the card says the server needs an update.
//
// The program is the probe (games/dos-games/test/fixtures/probe, CC0, written for Ludexa):
// its screen colour says what happened. Headful only (AGENTS.md).
//
//   npm run e2e:dos-games --workspace=web     # = xvfb-run -a node e2e/dos-games.e2e.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import { startFakeS3 } from './fake-s3.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = resolve(WEB, '../api');
const ROOT = resolve(WEB, '../..');
const SHOTS = join(WEB, 'e2e', 'results', 'dos-games');
mkdirSync(SHOTS, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const packs = require(join(ROOT, 'packages/game-packs/dist/node.js'));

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


const PROBE = readFileSync(join(ROOT, 'games/dos-games/test/fixtures/probe/PROBE.COM'));
// The platform's production policy narrowed to what matters here: scripts from this origin only.
const POLICY = (wasm) => `default-src 'self'; script-src 'self'${wasm ? " 'wasm-unsafe-eval'" : ''}; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'`;
const COLOURS = { blue: [0, 0, 170], green: [0, 170, 0], red: [170, 0, 0], yellow: [255, 255, 85] };

/** The DOS games pack's source: one game folder holding the probe program (CC0, written for Ludexa). */
function probeZip() {
  return Buffer.from(packs.writeZip([{ path: 'dos-files/Probe/PROBE.COM', data: new Uint8Array(PROBE) }], (d) => deflateRawSync(d)));
}

async function upload(owner, zip) {
  const form = new FormData();
  form.append('typeId', 'dos-games');
  form.append('file', new Blob([zip], { type: 'application/zip' }), 'dos-games.zip');
  const res = await fetch(`http://localhost:${API_PORT}/api/admin/game-packs/upload`, { method: 'POST', headers: { authorization: `Bearer ${owner}` }, body: form });
  return { status: res.status, json: await res.json().catch(() => undefined) };
}

async function readyPack(player) {
  for (let i = 0; i < 300; i += 1) {
    const pack = ((await call(player, 'GET', '/game-packs')).json?.data?.packs ?? []).find((p) => p.typeId === 'dos-games');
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

const card = (page) => page.locator('article[data-game-id="dos-games"]');

/** The colour in the middle of the game's screen, once it is one of the probe's colours. */
async function screenIs(page, name, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let seen = null;
  while (Date.now() < deadline) {
    seen = await page.evaluate(() => {
      const canvas = document.querySelector('[data-dos-screen]');
      if (!canvas || canvas.width === 0) return null;
      return [...canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data.slice(0, 3)];
    });
    if (seen && seen.every((v, i) => Math.abs(v - COLOURS[name][i]) <= 8)) return true;
    await page.waitForTimeout(200);
  }
  console.log(`  (screen is ${JSON.stringify(seen)}, wanted ${name})`);
  return false;
}

async function pick(page, title) {
  await page.getByRole('button', { name: new RegExp(`^${title}`) }).click();
  await page.locator('[data-dos-running]').waitFor({ timeout: 60000 });
  await page.locator('[data-dos-screen]').click();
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

  // 1. The owner uploads a .zip of DOS game folders; the server builds the DOS games pack.
  const up = await upload(owner, probeZip());
  check(up.status >= 200 && up.status < 300, `the owner uploads the DOS game files (${up.status})`);
  const built = await readyPack(playerToken);
  check(built.version === 1, `the server built the DOS games pack (${built.sha256.slice(0, 12)}…)`);

  // 2. A device whose server allows WebAssembly gets the pack by itself; the card is ready.
  const errors = [];
  const remote = [];
  const { context, page } = await device(browser, true, errors, remote);
  await card(page).getByText('Probe · Ready offline on this device').waitFor({ timeout: 60000 });
  check(true, 'the DOS Games card says the game is ready offline');
  await shot(page, '1-library.png');

  // 3. Play: the game list, the program starts, keys reach it, and it saves.
  await page.goto(`${BASE}/play/dos-games`);
  await page.getByRole('heading', { name: 'dos-files' }).or(page.getByText('Choose a game.')).first().waitFor({ timeout: 30000 });
  await pick(page, 'Probe');
  check(await screenIs(page, 'blue'), 'the program starts in DOSBox (a fresh drive: blue)');
  await shot(page, '2-started.png');
  await page.keyboard.press('Enter');
  check(await screenIs(page, 'green'), 'a key press reaches the program (Enter: green)');
  await page.keyboard.press('KeyS');
  check(await screenIs(page, 'red'), 'the program writes its save file (S: red)');
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await page.getByRole('button', { name: /^Probe/ }).waitFor({ timeout: 30000 });
  check(await page.getByRole('button', { name: /^Probe/ }).getByText('Saved progress').isVisible(), 'Save & exit keeps the game\'s progress');
  await shot(page, '3-saved.png');

  // 4. Offline, it plays, and the saved drive is back (yellow: SAVE.DAT exists).
  await context.setOffline(true);
  await page.goto(`${BASE}/play/dos-games`).catch(() => undefined);
  await pick(page, 'Probe');
  check(await screenIs(page, 'yellow'), 'offline, the game starts with its saved file');
  await shot(page, '4-offline-restored.png');
  await page.getByRole('button', { name: 'Save & exit' }).click();
  await context.setOffline(false);
  check(remote.length === 0, `nothing is fetched from another host (${remote.join(', ')})`);

  // 5. A server that does not allow WebAssembly yet: the card says why, nothing breaks.
  const blocked = await device(browser, false, errors, remote);
  await card(blocked.page).getByText(/cannot run them yet: your server needs an update/).waitFor({ timeout: 60000 });
  check(true, 'without WebAssembly the card says the server needs an update');
  await shot(blocked.page, '5-no-wasm.png');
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
console.log(failures.length === 0 ? `\ndos-games e2e: all checks passed (screenshots in ${SHOTS})` : `\ndos-games e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
