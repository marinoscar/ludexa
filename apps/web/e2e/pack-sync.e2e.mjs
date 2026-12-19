// A player's browser gets the server's game pack by itself (#164, epic #158), end to end
// against the REAL API and PostgreSQL, in a real headful Chromium:
//
//   1. The owner uploads the game files (the API builds the pack).
//   2. Player A's device signs in: the library shows, then the pack downloads in the
//      background (the card says "Getting ready"), and the card turns Ready.
//   3. The device goes offline and plays it: the game runs the server's pack.
//   4. The first download attempt fails: the library stays usable, and the next attempt
//      (when the device comes back online) gets the pack.
//   5. The owner replaces the pack: on its next online visit the device has the new one.
//   6. The owner removes it: on its next online visit the device no longer has it.
//   7. The owner adds it from a Git address on Administration → Game packs (#167): the server
//      fetches the archive from a local test Git server (e2e/api-git-fixture.cjs maps
//      github.com/example-org there; any other address keeps the egress guard), builds it,
//      and the device gets it and plays it offline.
//
// The game files are the cleared CC0 fixture (games/retro-adventure/fixtures/pack-original).
// Object storage is the small S3 stand-in (e2e/fake-s3.mjs). Headful only (AGENTS.md).
//
//   npm run e2e:pack-sync --workspace=web     # = xvfb-run -a node e2e/pack-sync.e2e.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import { startFakeS3 } from './fake-s3.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = resolve(WEB, '../api');
const ROOT = resolve(WEB, '../..');
const SHOTS = join(WEB, 'e2e', 'results', 'pack-sync');
mkdirSync(SHOTS, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const packs = require(join(ROOT, 'packages/game-packs/dist/node.js'));

const WEB_PORT = Number(process.env.WEB_PORT ?? 5316);
const API_PORT = Number(process.env.API_PORT ?? 3000);
const BASE = `http://localhost:${WEB_PORT}`;
const RUN = `${Date.now()}`;
const OWNER = `owner-${RUN}@example.test`;
const PLAYER = `player-a-${RUN}@example.test`;
const BUCKET = 'ludexa-e2e';
const NOT_IMPORTED = 'Practice levels included · Game files not on this device yet';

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

/** The fixture's game files as a .zip; `vary` adds a newline to one JSON file (still valid), so a second upload builds a different pack. */
function fixtureZip(vary = false, top = 'game-files-main') {
  const root = packs.folderRoot(join(ROOT, 'games/retro-adventure/fixtures/pack-original'), 'assets');
  const source = packs.folderSource(root, 'assets');
  const items = source.list().map((path) => {
    const data = new Uint8Array(source.read(path));
    return { path: `${top}/${path}`, data: vary && path === 'assets/gfx/title.json' ? new Uint8Array([...data, 10]) : data };
  });
  if (vary && !source.list().includes('assets/gfx/title.json')) throw new Error(`no assets/gfx/title.json in ${source.list().slice(0, 5)}`);
  return Buffer.from(packs.writeZip(items, (d) => deflateRawSync(d)));
}

/**
 * A local test Git server: answers a repository's archive download, `/<org>/<repo>/archive/<ref>.zip`,
 * as a Git host does (one top folder, `<repo>-<ref>/`), with the cleared fixture pack.
 */
function startGitServer() {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    const m = /^\/example-org\/fixture-pack\/archive\/([A-Za-z0-9._-]+)\.zip$/.exec(req.url ?? '');
    if (!m) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/zip' }).end(fixtureZip(false, `fixture-pack-${m[1]}`));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((done) => server.close(done)) })));
}

async function upload(owner, zip) {
  const form = new FormData();
  form.append('typeId', 'retro-adventure');
  form.append('file', new Blob([zip], { type: 'application/zip' }), 'game-files.zip');
  const res = await fetch(`http://localhost:${API_PORT}/api/admin/game-packs/upload`, { method: 'POST', headers: { authorization: `Bearer ${owner}` }, body: form });
  return { status: res.status, json: await res.json().catch(() => undefined) };
}

/** Waits until the server lists a built pack whose sha256 differs from `previous`. */
async function readyPack(player, previous) {
  for (let i = 0; i < 300; i += 1) {
    const pack = (await call(player, 'GET', '/game-packs')).json?.data?.packs?.[0];
    if (pack && pack.sha256 !== previous) return pack;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('the pack did not reach Ready');
}

/** The server pack this browser holds (its sha256), read from the game's own database. */
function deviceSha(page) {
  return page.evaluate(
    () =>
      new Promise((resolveSha) => {
        const open = indexedDB.open('ludexa-retro-adventure-packs');
        open.onerror = () => resolveSha(null);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('packs')) return resolveSha(null);
          const get = db.transaction('packs', 'readonly').objectStore('packs').get('personal');
          get.onsuccess = () => resolveSha(get.result?.origin?.source === 'server' ? get.result.origin.sha256 : null);
          get.onerror = () => resolveSha(null);
        };
      }),
  );
}

async function untilDeviceSha(page, sha, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await deviceSha(page)) === sha) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

const card = (page) => page.locator('article[data-game-id="retro-adventure"]');

async function run(browser, s3) {
  const owner = await apiSignIn(OWNER, 'admin');
  const storage = await call(owner, 'PUT', '/admin/storage-config', {
    provider: 's3compatible',
    bucket: BUCKET,
    region: 'us-east-1',
    endpoint: s3.endpoint,
    accessKeyId: 'e2e-access',
    secretAccessKey: 'e2e-secret-not-real',
    forcePathStyle: true,
  });
  check(storage.status === 200, `object storage is set up (${storage.status})`);
  for (const pack of (await call(owner, 'GET', '/admin/game-packs')).json?.data?.packs ?? []) await call(owner, 'DELETE', `/admin/game-packs/${pack.id}`);
  check((await call(owner, 'POST', '/allowlist', { email: PLAYER })).status === 201, 'the owner invites Player A');
  const playerToken = await apiSignIn(PLAYER, 'viewer');

  // 1. The owner uploads the game files.
  const up = await upload(owner, fixtureZip());
  check(up.status >= 200 && up.status < 300, `the owner uploads the game files (${up.status})`);
  const first = await readyPack(playerToken, null);
  check(first.version === 1, `the server built version 1 (${first.sha256.slice(0, 12)}…)`);

  // 2. Device 1 signs in; the first download attempt fails (4), the library stays usable.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await phone.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  let failNext = true;
  const downloads = [];
  await page.route('**/api/game-packs/*/download', async (route) => {
    downloads.push(Date.now());
    if (failNext) {
      failNext = false;
      await route.abort('connectionreset');
    } else await route.continue();
  });
  await page.goto(`${BASE}/`);
  await page.getByRole('heading', { name: 'Sign in to play' }).waitFor({ timeout: 30000 });
  await page.context().request.post(`${BASE}/api/auth/test/login`, { data: { email: PLAYER, role: 'viewer' }, maxRedirects: 0 });
  await page.getByRole('link', { name: 'Sign in' }).click();
  await card(page).waitFor({ timeout: 30000 });
  check(await card(page).getByText(NOT_IMPORTED).isVisible(), 'the library shows at once, before any pack');
  const t0 = Date.now();
  while (downloads.length === 0 && Date.now() - t0 < 30000) await page.waitForTimeout(100);
  check(downloads.length === 1, 'the background sync tried the download after the library showed');
  await page.waitForTimeout(500);
  check((await page.getByRole('dialog').count()) === 0 && (await page.getByRole('alert').count()) === 0, 'a failed download shows nothing in front of the player');
  check(await card(page).getByRole('link', { name: 'Play Retro Adventure' }).isVisible(), 'after a failed download the library is usable');
  check((await deviceSha(page)) === null, 'nothing half-downloaded is kept');
  await shot(page, '1-after-failed-download.png');

  // #187: a Classic game started before the server's files arrive plays the practice levels.
  await page.goto(`${BASE}/play/retro-adventure?mode=classic`);
  await page.locator('[data-pack]').first().waitFor({ timeout: 30000 });
  check((await page.locator('[data-pack]').first().getAttribute('data-pack')) === 'ludexa-practice', 'before the files arrive, a Classic game plays the practice levels');
  check((await page.locator('[data-practice-offer]').count()) === 0, 'with no server game on the device, no offer is shown');
  await page.getByRole('link', { name: 'Back to the library' }).click();
  await card(page).waitFor({ timeout: 30000 });

  // The device comes back online: the next attempt gets the pack.
  await phone.setOffline(true);
  await phone.setOffline(false);
  check(await untilDeviceSha(page, first.sha256), 'coming back online retries, and the device holds the server pack');
  await card(page).getByText(/Ready offline on this device/).waitFor({ timeout: 15000 });
  const readyLine = await card(page).locator('[data-availability]').textContent();
  check(/Prince of Persia · Ready offline on this device/.test(readyLine ?? ''), `the card says the pack is ready: "${readyLine}"`);
  await shot(page, '2-ready.png');

  // #187: the server's game by name, the old practice save says so, one tap switches.
  check(await card(page).getByRole('heading', { name: 'Prince of Persia' }).isVisible(), 'the card is titled with the server game\'s name');
  const resumeLine = await page.locator('li', { has: page.getByRole('link', { name: /^Resume Prince of Persia/ }) }).first().textContent();
  check(/Practice levels · Classic/.test(resumeLine ?? ''), `the resume card says the save is on the practice levels: "${resumeLine}"`);
  await page.goto(`${BASE}/play/retro-adventure?mode=classic`);
  await page.locator('[data-practice-offer]').waitFor({ timeout: 30000 });
  check((await page.locator('header').getByText('Prince of Persia').count()) > 0, 'the play screen is titled with the server game\'s name');
  check((await page.locator('[data-pack]').first().getAttribute('data-pack')) === 'ludexa-practice', 'the old save still plays the practice levels (its save is kept)');
  await shot(page, '2b-practice-offer.png');
  await page.locator('[data-practice-offer]').getByRole('button', { name: 'Start Prince of Persia' }).click();
  await page.locator('[data-practice-offer]').getByRole('button', { name: 'Keep practising' }).waitFor({ timeout: 5000 });
  await page.locator('[data-practice-offer]').getByRole('button', { name: 'Start Prince of Persia' }).click();
  await page.locator('[data-pack="prince-of-persia"]').waitFor({ timeout: 30000 });
  check(true, 'one confirmed tap starts a new Classic game on the server\'s files');
  check((await page.locator('[data-practice-offer]').count()) === 0, 'the offer is gone on the server game');
  await page.getByRole('link', { name: 'Back to the library' }).click();
  await card(page).waitFor({ timeout: 30000 });

  // 3. Offline, it plays the server's pack.
  await phone.setOffline(true);
  await page.goto(`${BASE}/play/retro-adventure`).catch(() => undefined);
  await page.locator('[data-pack]').first().waitFor({ timeout: 30000 });
  const playing = await page.locator('[data-pack]').first().getAttribute('data-pack');
  check(playing === 'prince-of-persia', `offline, the game runs the server's pack (data-pack="${playing}")`);
  check((await page.locator('[data-sign-in-required]').count()) === 0, 'offline: no sign-in screen');
  await shot(page, '3-offline-playing.png');
  await page.goto(`${BASE}/`).catch(() => undefined);
  await phone.setOffline(false);

  // 5. The owner replaces the pack; the device updates on its next online visit.
  const up2 = await upload(owner, fixtureZip(true));
  check(up2.status >= 200 && up2.status < 300, `the owner replaces the pack (${up2.status})`);
  const second = await readyPack(playerToken, first.sha256);
  check(second.version === 2 && second.sha256 !== first.sha256, `the server built version 2 (${second.sha256.slice(0, 12)}…)`);
  await page.goto(`${BASE}/`);
  await card(page).waitFor({ timeout: 30000 });
  check(await untilDeviceSha(page, second.sha256), 'on its next online visit the device has version 2');

  // 6. The owner removes it; on the next online visit it is gone from the device.
  check((await call(owner, 'DELETE', `/admin/game-packs/${second.id}`)).status < 300, 'the owner removes the pack');
  await page.goto(`${BASE}/`);
  await card(page).waitFor({ timeout: 30000 });
  check(await untilDeviceSha(page, null), 'on its next online visit the pack is removed from the device');
  await card(page).getByText(NOT_IMPORTED).waitFor({ timeout: 15000 });
  check(true, 'the card is back to the practice levels');
  await shot(page, '4-removed.png');

  // 7. The owner adds the pack from a Git address on Administration → Game packs (#167): the
  //    server fetches the repository's archive (here from the local test Git server), builds it,
  //    and the device gets it on its next online visit and plays it offline.
  const admin = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const adminPage = await admin.newPage();
  adminPage.on('pageerror', (error) => errors.push(String(error)));
  await admin.request.post(`${BASE}/api/auth/test/login`, { data: { email: OWNER, role: 'admin' }, maxRedirects: 0 });
  await adminPage.goto(`${BASE}/admin/settings/game-packs`);
  await adminPage.getByRole('heading', { name: 'Game packs' }).waitFor({ timeout: 30000 });
  const popCard = adminPage.locator('[data-pack-type="retro-adventure"]');
  await popCard.getByRole('tab', { name: 'From a Git URL' }).click();
  await popCard.getByLabel('Repository or .zip address').fill('https://github.com/example-org/fixture-pack');
  await popCard.getByLabel('Branch or tag (optional)').fill('v1');
  await popCard.getByRole('button', { name: 'Add', exact: true }).click();
  await popCard.getByText('Ready', { exact: true }).waitFor({ timeout: 90000 });
  check(gitServer.requests.includes('/example-org/fixture-pack/archive/v1.zip'), `the server fetched the repository's archive (${gitServer.requests.join(', ')})`);
  const gitLine = await popCard.getByText(/^Version \d+ · /).textContent();
  check(/^Version \d+ · \d+ KB · \d+ files$/.test(gitLine ?? ''), `a Git address reaches Ready on the admin page: "${gitLine}"`);
  await shot(adminPage, '5-git-ready.png');
  const fromGit = await readyPack(playerToken, null);
  await page.goto(`${BASE}/`);
  await card(page).waitFor({ timeout: 30000 });
  check(await untilDeviceSha(page, fromGit.sha256), 'on its next online visit the device has the pack from Git');
  await phone.setOffline(true);
  await page.goto(`${BASE}/play/retro-adventure`).catch(() => undefined);
  await page.locator('[data-pack]').first().waitFor({ timeout: 30000 });
  check((await page.locator('[data-pack]').first().getAttribute('data-pack')) === 'prince-of-persia', 'offline, the game runs the pack from Git');
  await shot(page, '6-git-offline-playing.png');
  await phone.setOffline(false);
  await admin.close();

  check(errors.length === 0, `no page error (${errors.join('; ')})`);
  Object.assign(results, { first: first.sha256, second: second.sha256, fromGit: fromGit.sha256, downloads: downloads.length });
  await phone.close();
}

const s3 = await startFakeS3(BUCKET);
const gitServer = await startGitServer();
// The API, with Git archive addresses under github.com/example-org read from the local test Git
// server (e2e/api-git-fixture.cjs); every other address keeps the production egress guard.
const api = start('node', [join(WEB, 'e2e/api-git-fixture.cjs')], {
  cwd: API,
  env: {
    ...process.env,
    PORT: String(API_PORT),
    GIT_FIXTURE_ORIGIN: gitServer.origin,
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
  await run(browser, s3);
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.error(error);
  console.error(api.log.slice(-40).join(''));
} finally {
  await browser?.close();
  web.stop();
  api.stop();
  await s3.close();
  await gitServer.close();
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ ...results, failures }, null, 2)}\n`);
}
console.log(failures.length === 0 ? `\npack-sync e2e: all checks passed (screenshots in ${SHOTS})` : `\npack-sync e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
