#!/usr/bin/env node
// Sign-in required to play, and backup with a revoked session (#13, #137, docs/accounts.md),
// end to end in a real headful Chromium (never headless: AGENTS.md). Run after
// `npm run build --workspace=web`:
//
//   npm run e2e:backup --workspace=web           # = xvfb-run -a node e2e/backup.e2e.mjs
//
// The API is a fake served by Playwright's request routing (no server, no
// OAuth provider, no real account): a refresh that answers with an access
// token for `account-e2e` stands in for the HttpOnly refresh cookie a real
// sign-in would have set. What it proves:
//  0. A device that never signed in sees only the sign-in screen (#137); Sign
//     in returns to the library.
//  1. Signed in, Settings → Account backs up with the account; linking Player 1
//     explains what is uploaded, then pushes its finished game once.
//  2. The session is then revoked (every refresh and sync answers 401). Tally
//     starts, plays to the end and saves; no dialog, no sign-in screen and no
//     navigation appear in front of it, while backup tries in the background.
//  3. The next library visit asks to "Sign in again to keep playing".
//  4. Signing in again returns to the library; nothing local was lost (Stats).
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/backup/).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5312);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'backup'));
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
const results = {};
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

async function startPreview() {
  if (process.env.BASE_URL) return { base: process.env.BASE_URL, stop: () => undefined };
  const child = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const base = `http://localhost:${PORT}`;
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(base)).ok) return { base, stop: () => process.kill(-child.pid, 'SIGTERM') };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  process.kill(-child.pid, 'SIGTERM');
  throw new Error(`vite preview did not start on ${base} (did you run the build?)`);
}

const ACCOUNT_ID = 'account-e2e';
const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const ACCESS_TOKEN = `${b64url({ alg: 'none' })}.${b64url({ sub: ACCOUNT_ID, exp: 4102444800 })}.e2e`;
const USER = {
  id: ACCOUNT_ID,
  email: 'player-a@example.test',
  displayName: 'Player A',
  profileImageUrl: null,
  roles: [],
  permissions: [],
  memberships: [],
  activeOrg: null,
};

/** The fake API: `signedIn` answers like a live session, otherwise like a revoked one. */
function fakeApi(state) {
  const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  return async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    state.requests.push(`${request.method()} ${path}`);
    if (!state.signedIn) return json(route, 401, { message: 'Refresh token has been revoked', statusCode: 401 });
    if (path === '/api/auth/refresh') return json(route, 200, { data: { accessToken: ACCESS_TOKEN, expiresIn: 900 } });
    if (path === '/api/auth/me') return json(route, 200, { data: USER });
    if (path === '/api/auth/providers') return json(route, 200, { data: { providers: [{ name: 'google', enabled: true }] } });
    if (path === '/api/sync/push') {
      const body = request.postDataJSON();
      state.pushedOps.push(...body.ops);
      return json(route, 200, { data: { acked: body.ops.map((op) => op.opId), rejected: [], serverRevision: state.pushedOps.length } });
    }
    if (path === '/api/sync/pull') return json(route, 200, { data: { records: [], nextSince: 0, hasMore: false, serverRevision: state.pushedOps.length } });
    return json(route, 404, { message: 'Not found' });
  };
}

async function playToEnd(page) {
  for (let i = 0; i < 20; i += 1) {
    if (await page.getByRole('button', { name: 'Play again' }).isVisible()) return true;
    await page.getByRole('button', { name: 'Take' }).click();
    await page.waitForTimeout(50);
  }
  return page.getByRole('button', { name: 'Play again' }).isVisible();
}

async function run(browser, base) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const state = { signedIn: true, requests: [], pushedOps: [] };
  await context.route('**/api/**', fakeApi(state));
  const page = await context.newPage();
  const visited = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname);
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  // 0. A device that never signed in sees only the sign-in screen (#137). Sign in returns to the library.
  await page.goto(`${base}/play/test-game`);
  await page.getByRole('heading', { name: 'Sign in to play' }).waitFor({ timeout: 30000 });
  check((await page.getByRole('button', { name: 'Take' }).count()) === 0, 'before signing in: the sign-in screen, no game');
  await page.screenshot({ path: join(SHOTS, 'sign-in-required-390.png') });
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('article', { name: 'Tally' }).waitFor({ timeout: 15000 });
  check(new URL(page.url()).pathname === '/', `signing in returns to the library (${new URL(page.url()).pathname})`);

  // A finished game: it is on this device only until its profile is backed up.
  await page.goto(`${base}/play/test-game`);
  check(await playToEnd(page), 'a game played after signing in');

  // 1. Signed in: Settings → Account, link Player 1.
  await page.goto(`${base}/settings`);
  await page.getByRole('link', { name: /^Account/ }).click();
  await page.getByText('Signed in as Player A.').waitFor({ timeout: 10000 });
  const row = page.getByRole('listitem', { name: 'Player 1' });
  await row.getByText('This device only').waitFor();
  check(state.pushedOps.length === 0, 'nothing is uploaded before a profile is linked');
  await row.getByRole('button', { name: 'Back up' }).click();
  const dialog = page.getByRole('dialog', { name: 'Back up Player 1?' });
  await dialog.waitFor();
  check(await dialog.getByText(/will be uploaded to your account/).isVisible(), 'linking explains what will be uploaded');
  await page.screenshot({ path: join(SHOTS, 'link-dialog-390.png') });
  await dialog.getByRole('button', { name: 'Back up' }).click();
  await row.getByText('Backed up').waitFor();
  await page.getByText(/Last backed up/).waitFor({ timeout: 10000 });
  // Sent from the outbox and from the "upload existing" snapshot: the same result id, which the server keeps once.
  const results1 = [...new Set(state.pushedOps.filter((op) => op.entity === 'result').map((op) => op.entityId))];
  check(results1.length === 1, `the finished game was uploaded, as one result id (${results1.length})`);
  await page.screenshot({ path: join(SHOTS, 'account-signed-in-390.png'), fullPage: true });

  // 2. The session is revoked during play: the game keeps going, with no dialog and no navigation.
  state.signedIn = false;
  const before = state.requests.length;
  visited.length = 0;
  await page.goto(`${base}/play/test-game`);
  const played = await playToEnd(page);
  check(played, 'with a revoked session, Tally starts and plays to the end');
  await page.waitForTimeout(3000); // backup starts in the background, after the page rendered
  const attempted = state.requests.slice(before);
  check(attempted.includes('POST /api/auth/refresh'), `backup tried in the background (${attempted.join(', ') || 'no request'})`);
  check(!attempted.some((r) => r.includes('/sync/')), 'no sync request was sent with an ended session');
  const dialogs = await page.getByRole('dialog').count();
  check(dialogs === 0, 'no dialog in front of the game');
  check((await page.locator('[data-sign-in-required]').count()) === 0, 'no sign-in screen in front of the running game');
  check(!visited.some((path) => path.startsWith('/login') || path.startsWith('/account')), `no navigation to sign-in (${visited.join(' → ')})`);
  await page.screenshot({ path: join(SHOTS, 'play-revoked-390.png') });

  // 3. The next library visit locks the device with "Sign in again"; nothing local is lost.
  await page.goto(`${base}/`);
  const again = await page
    .getByRole('heading', { name: 'Sign in again to keep playing' })
    .waitFor({ timeout: 10000 })
    .then(() => true, () => false);
  check(again, 'the library asks to "Sign in again to keep playing"');
  await page.screenshot({ path: join(SHOTS, 'library-revoked-390.png'), fullPage: true });

  // 4. Signing in again with the same account returns to the library, with both games kept.
  state.signedIn = true;
  await page.getByRole('link', { name: 'Sign in again' }).click();
  await page.getByRole('article', { name: 'Tally' }).waitFor({ timeout: 15000 });
  check(new URL(page.url()).pathname === '/', `signing in again returns to the library (${new URL(page.url()).pathname})`);
  await page.goto(`${base}/stats`);
  const games = page.getByText('Games finished').locator('..');
  await games.filter({ hasText: /^2/ }).waitFor({ timeout: 5000 }).catch(() => undefined);
  const finished = await games.textContent();
  check(/2/.test(finished ?? ''), `both games are kept on this device (${(finished ?? '').trim()})`);
  check(errors.length === 0, `no page error (${errors.join('; ')})`);
  Object.assign(results, { pushedResults: results1.length, revokedRequests: attempted, dialogs, visited, finished });
  await context.close();
}

const preview = await startPreview();
// Headful, always (AGENTS.md: never a headless browser). Under CI or a container, run it in xvfb-run.
const browser = await chromium.launch({ headless: false });
try {
  await run(browser, preview.base);
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.error(error);
} finally {
  await browser.close();
  preview.stop();
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ ...results, failures }, null, 2)}\n`);
}
console.log(failures.length === 0 ? `\nbackup e2e: all checks passed (screenshots in ${SHOTS})` : `\nbackup e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
