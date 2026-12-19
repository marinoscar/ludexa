// Administration → Game packs (#163, epic #158), end to end against the REAL API and
// PostgreSQL, in a real headful Chromium:
//
//   1. The owner opens Administration → Game packs: the game is listed with no files.
//   2. The owner uploads the game files as a .zip: the page shows Processing, the API's own
//      worker builds the pack, and the page reaches Ready with the version and size.
//   3. The owner replaces it from a Git address on the local network: the server's egress
//      guard refuses it, the page shows Failed in plain words, and players keep the pack.
//   4. A player's device lists the pack and downloads it (the #162 route); the bytes match.
//   5. The owner removes it, after the page asks first.
//
// Object storage is a small S3-compatible store started here (e2e/fake-s3.mjs), set up
// through the API like an administrator would. The game files are the cleared CC0 fixture
// (games/retro-adventure/fixtures/pack-original), never the original game's files.
//
// A Git address that reaches Ready needs the public internet (the guard refuses a local
// server, which is the point of it): the API's real-database tier proves that path with a
// scripted download (apps/api/test/game-packs.db.spec.ts).
//
// Needs: the web build, the API build (which builds @ludexa/game-packs), a migrated and
// seeded PostgreSQL, and the API's environment (the CI `env:` block). The API is started here.
//
//   npm run e2e:game-packs --workspace=web     # = xvfb-run -a node e2e/game-packs.e2e.mjs
//
// Headful only (AGENTS.md). Invented addresses only (`@example.test`).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import { startFakeS3 } from './fake-s3.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = resolve(WEB, '../api');
const ROOT = resolve(WEB, '../..');
const SHOTS = join(WEB, 'e2e', 'results', 'game-packs');
mkdirSync(SHOTS, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const packs = require(join(ROOT, 'packages/game-packs/dist/node.js'));

const WEB_PORT = Number(process.env.WEB_PORT ?? 5315);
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
  return { status: res.status, headers: res.headers, bytes, json: type.includes('json') && bytes.length ? JSON.parse(bytes.toString('utf8')) : undefined };
}

/** The fixture's game files, zipped as a download from a Git host would be. */
function fixtureZip() {
  const root = packs.folderRoot(join(ROOT, 'games/retro-adventure/fixtures/pack-original'), 'assets');
  const source = packs.folderSource(root, 'assets');
  const items = source.list().map((path) => ({ path: `game-files-main/${path}`, data: new Uint8Array(source.read(path)) }));
  return Buffer.from(packs.writeZip(items, (d) => deflateRawSync(d)));
}

async function run(browser, s3) {
  const owner = await apiSignIn(OWNER, 'admin');
  // Object storage, set up as an administrator does on Administration → Storage.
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
  // Start from no pack (a rerun against the same database).
  const before = await call(owner, 'GET', '/admin/game-packs');
  for (const pack of before.json?.data?.packs ?? []) await call(owner, 'DELETE', `/admin/game-packs/${pack.id}`);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const signIn = await context.request.post(`${BASE}/api/auth/test/login`, { data: { email: OWNER, role: 'admin' }, maxRedirects: 0 });
  check(signIn.status() === 302, `the owner signs in in the browser (${signIn.status()})`);

  // 1. The page, with the game and no files. The Prince of Persia card (DOS Games has its own, #172).
  const pop = page.locator('[data-pack-type="retro-adventure"]');
  await page.goto(`${BASE}/admin/settings/game-packs`);
  await page.getByRole('heading', { name: 'Game packs' }).waitFor({ timeout: 30000 });
  check(await pop.getByText('No game files yet: players see the practice levels only.').isVisible(), 'the game is listed with no files');
  check(await page.locator('[data-pack-type="dos-games"]').getByText('No game files yet: players have no DOS games to play.').isVisible(), 'DOS Games has its own card with its own wording (#172)');
  check(await page.getByText('Use only game files you’re entitled to use.').isVisible(), 'the entitlement line shows');
  await shot(page, '1-empty.png');

  // 2. Upload the .zip; Processing; Ready.
  await pop.getByRole('tab', { name: 'Upload a .zip' }).click();
  await pop.getByLabel('Game files .zip').setInputFiles({ name: 'game-files.zip', mimeType: 'application/zip', buffer: fixtureZip() });
  await pop.getByRole('button', { name: 'Upload' }).click();
  await pop.getByText(/Processing|Ready/).first().waitFor({ timeout: 15000 });
  const sawProcessing = await pop.getByText('Processing').isVisible();
  console.log(`  (Processing ${sawProcessing ? 'seen' : 'already over'} before Ready)`);
  await pop.getByText('Ready', { exact: true }).waitFor({ timeout: 60000 });
  const versionLine = await pop.getByText(/^Version 1 · /).textContent();
  check(/^Version 1 · \d+ KB · \d+ files$/.test(versionLine ?? ''), `the upload reaches Ready: "${versionLine}"`);
  check(await pop.getByText('From an uploaded .zip').isVisible(), 'the source shows as an upload');
  await shot(page, '2-ready.png');

  // 3. Replace from a Git address on the local network: Failed, in plain words; players keep the pack.
  await pop.getByRole('button', { name: 'Replace' }).click();
  await pop.getByLabel('Repository or .zip address').fill('https://127.0.0.1:9/game-files.zip');
  await pop.getByRole('button', { name: 'Replace' }).click();
  await pop.getByText('Failed', { exact: true }).waitFor({ timeout: 60000 });
  const reason = await pop.getByRole('alert').filter({ hasText: 'private or local network' }).textContent();
  check(/private or local network.*Players keep the previous version\./.test(reason ?? ''), `a refused Git address fails in plain words: "${reason}"`);
  await shot(page, '3-failed.png');

  // 4. A player's device lists the pack and downloads the same bytes.
  const player = await apiSignIn(PLAYER, 'viewer');
  const list = await call(player, 'GET', '/game-packs');
  const offered = list.json?.data?.packs?.[0];
  check(list.status === 200 && offered?.typeId === 'retro-adventure' && offered?.version === 1, `a player sees the pack (${list.status}, version ${offered?.version})`);
  const file = await call(player, 'GET', `/game-packs/${offered?.id}/download`);
  const sha = createHash('sha256').update(file.bytes).digest('hex');
  check(file.status === 200 && sha === offered?.sha256, `the player downloads it and the sha256 matches (${file.status})`);
  check([...s3.objects.keys()].some((key) => key.startsWith('game-packs/packs/')), 'the pack is in object storage');

  // 5. Remove, after the page asks.
  await pop.getByRole('button', { name: 'Remove' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Prince of Persia?' });
  await dialog.waitFor({ timeout: 10000 });
  check(true, 'Remove asks first');
  await shot(page, '4-confirm-remove.png');
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await pop.getByText('No game files yet: players see the practice levels only.').waitFor({ timeout: 15000 });
  check((await call(player, 'GET', '/game-packs')).json?.data?.packs?.length === 0, 'after Remove, players see no pack');
  check(![...s3.objects.keys()].some((key) => key.startsWith('game-packs/')), 'its files are deleted from storage');

  // The page at the widths the console supports.
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(overflow <= 0, `no sideways scroll at ${width} px (${overflow})`);
    await shot(page, `5-width-${width}.png`);
  }
  check(errors.length === 0, `no page error (${errors.join('; ')})`);
  Object.assign(results, { versionLine, reason, downloaded: file.bytes.length });
  await context.close();
}

const s3 = await startFakeS3(BUCKET);
const api = start('node', ['dist/main.js'], {
  cwd: API,
  env: {
    ...process.env,
    PORT: String(API_PORT),
    APP_URL: BASE,
    NODE_ENV: process.env.NODE_ENV ?? 'development',
    // The storage secret is stored encrypted: a test key, unless the environment has one.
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
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ ...results, failures }, null, 2)}\n`);
}
console.log(failures.length === 0 ? `\ngame-packs e2e: all checks passed (screenshots in ${SHOTS})` : `\ngame-packs e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
