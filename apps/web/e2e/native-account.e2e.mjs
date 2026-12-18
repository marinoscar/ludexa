#!/usr/bin/env node
// The Android app's Settings → Account and backup, end to end in a real
// headful Chromium (never headless: AGENTS.md), #14, docs/accounts.md
// ("Android"). Run after `npm run build --workspace=web`:
//
//   npm run e2e:native-account --workspace=web   # = xvfb-run -a node e2e/native-account.e2e.mjs
//
// The page gets a fake `ludexaNative` port (what the APK's
// addWebMessageListener injects); its state lives in this script, behind
// `page.exposeBinding`, so it survives reloads like the native side does. No
// server, no OAuth provider, no real account and no token exist. What it proves:
//  0. A phone that never signed in sees only the sign-in screen (#137).
//  1. Sign in asks the native side to open the browser and shows the code;
//     after approval it returns to the library and backup runs through the
//     bridge. The page never requests /api (every request is aborted and counted).
//  2. With the session expired, then with no network and the backend down,
//     Tally plays to the end with no dialog. An expired session locks the
//     library at the next visit; the others say so in one quiet line in Settings.
//  3. Sign in again recovers; Sign out locks the phone and keeps the games,
//     which are all there after signing in again.
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/native-account/).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5314);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'native-account'));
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

const ACCOUNT = { accountId: 'account-e2e', displayName: 'Player A' };

/** The native side: the same operations and answers as apps/android BridgePolicy.kt. */
function fakeNative() {
  const state = { session: 'signed-out', network: 'up', messages: [], opened: [], pushedOps: [] };
  const sessionReply = () => {
    switch (state.session) {
      case 'pending':
        return { type: 'session', available: true, state: 'pending', userCode: 'ABCD-1234' };
      case 'signed-in':
        return { type: 'session', available: true, state: 'signed-in', account: ACCOUNT, expiresAt: '2027-07-01T00:00:00.000Z' };
      case 'expired':
        return { type: 'session', available: true, state: 'expired', account: ACCOUNT };
      default:
        return { type: 'session', available: true, state: 'signed-out', server: 'https://ludexa.example.test' };
    }
  };
  const sync = (data) => {
    if (state.session !== 'signed-in') return { type: 'sync', ok: false, kind: 'unauthorized' };
    if (state.network === 'dns-failure') return { type: 'sync', ok: false, kind: 'offline' };
    if (state.network === 'server-down') return { type: 'sync', ok: false, kind: 'server', status: 503 };
    return { type: 'sync', ok: true, data };
  };
  const handle = (message) => {
    state.messages.push(message.type);
    switch (message.type) {
      case 'session.state':
        return sessionReply();
      case 'session.signIn':
        state.session = 'pending';
        state.opened.push('https://api.example.test/activate?code=ABCD-1234');
        return sessionReply();
      case 'session.cancelSignIn':
        state.session = 'signed-out';
        return sessionReply();
      case 'session.signOut':
        state.session = 'signed-out';
        return sessionReply();
      case 'sync.push': {
        const reply = sync({ acked: message.body.ops.map((op) => op.opId), rejected: [], serverRevision: state.pushedOps.length + 1 });
        if (reply.ok) state.pushedOps.push(...message.body.ops);
        return reply;
      }
      case 'sync.pull':
        return sync({ records: [], nextSince: 0, hasMore: false, serverRevision: state.pushedOps.length });
      default:
        return { type: 'error', code: 'unknown_type' };
    }
  };
  return { state, handle };
}

const INSTALL_PORT = `
  window.ludexaNative = {
    onmessage: null,
    postMessage(text) {
      const message = JSON.parse(text);
      window.__native(text).then((reply) => {
        if (this.onmessage) this.onmessage({ data: JSON.stringify({ ...JSON.parse(reply), id: message.id }) });
      });
    },
  };
`;

async function playToEnd(page) {
  for (let i = 0; i < 20; i += 1) {
    if (await page.getByRole('button', { name: 'Play again' }).isVisible()) return true;
    await page.getByRole('button', { name: 'Take' }).click();
    await page.waitForTimeout(50);
  }
  return page.getByRole('button', { name: 'Play again' }).isVisible();
}

async function waitText(page, text, timeout = 10000) {
  return page
    .getByText(text)
    .first()
    .waitFor({ timeout })
    .then(() => true, () => false);
}

async function run(browser, base) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const apiRequests = [];
  await context.route('**/api/**', (route) => {
    apiRequests.push(route.request().url());
    return route.abort();
  });
  const native = fakeNative();
  await context.exposeBinding('__native', (_source, text) => JSON.stringify(native.handle(JSON.parse(text))));
  await context.addInitScript(INSTALL_PORT);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const visited = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname);
  });

  // 0. A phone that never signed in sees only the sign-in screen (#137).
  await page.goto(`${base}/play/test-game`);
  await page.getByRole('heading', { name: 'Sign in to play' }).waitFor({ timeout: 30000 });
  check((await page.getByRole('button', { name: 'Take' }).count()) === 0, 'before signing in: the sign-in screen, no game');
  check(await waitText(page, 'Signs in to ludexa.example.test.'), 'the sign-in screen names the server the app signs in to (#140)');

  // 1. Sign in through the (fake) system browser; the app returns to the library.
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  check(await waitText(page, 'ABCD-1234'), 'the sign-in code is shown while the browser approval is pending');
  check(native.state.opened.length === 1, 'the native side was asked to open the approval page');
  await page.screenshot({ path: join(SHOTS, 'account-pending-390.png'), fullPage: true });
  native.state.session = 'signed-in';
  await page.getByRole('article', { name: 'Tally' }).waitFor({ timeout: 15000 });
  check(new URL(page.url()).pathname === '/', `signed in after the approval, back in the library (${new URL(page.url()).pathname})`);
  await page.goto(`${base}/play/test-game`);
  check(await playToEnd(page), 'a game played after signing in');
  await page.goto(`${base}/account`);
  check(await waitText(page, 'Signed in as Player A.'), 'Settings → Account shows the account');
  // The player's profiles are backed up to their account (#138), with nothing to link.
  const row = page.getByRole('listitem', { name: 'Player 1' });
  await row.getByText('Backed up').waitFor();
  for (let i = 0; i < 50 && !native.state.pushedOps.some((op) => op.entity === 'result'); i += 1) await page.waitForTimeout(200);
  check(await waitText(page, /Last backed up/), 'backup ran through the bridge');
  const pushedResults = new Set(native.state.pushedOps.filter((op) => op.entity === 'result').map((op) => op.entityId)).size;
  check(pushedResults === 1, `the finished game was uploaded through the bridge (${pushedResults})`);
  await page.screenshot({ path: join(SHOTS, 'account-signed-in-390.png'), fullPage: true });

  // 2. Expired, no network, backend down: the game plays. An expired session locks
  //    the library at the next visit ("Sign in again to keep playing"); the others pause backup quietly.
  for (const [label, apply, line] of [
    ['expired', () => (native.state.session = 'expired'), 'Sign in again to keep playing'],
    ['dns-failure', () => ((native.state.session = 'signed-in'), (native.state.network = 'dns-failure')), 'Backup paused: no connection. Games play as usual.'],
    ['backend-down', () => (native.state.network = 'server-down'), 'Backup will try again later'],
  ]) {
    apply();
    visited.length = 0;
    await page.goto(`${base}/play/test-game`);
    const played = await playToEnd(page);
    await page.waitForTimeout(2500); // backup starts in the background after the first render
    check(played, `${label}: Tally plays to the end`);
    check((await page.getByRole('dialog').count()) === 0, `${label}: no dialog in front of the game`);
    check(!visited.some((p) => p !== '/play/test-game'), `${label}: no navigation away from the game (${visited.join(' → ')})`);
    await page.screenshot({ path: join(SHOTS, `play-${label}-390.png`) });
    await page.goto(`${base}/settings`);
    check(await waitText(page, line), `${label}: Settings says "${line}"`);
    await page.screenshot({ path: join(SHOTS, `settings-${label}-390.png`), fullPage: true });
  }

  // 3. Recovery and sign-out.
  native.state.network = 'up';
  native.state.session = 'expired';
  await page.goto(`${base}/account`);
  await page.getByRole('button', { name: 'Sign in again' }).click();
  native.state.session = 'signed-in';
  check(await waitText(page, 'Signed in as Player A.'), 'Sign in again recovers');
  check(await waitText(page, 'Backup is on.'), 'backup resumes');
  await page.getByRole('button', { name: 'Sign out' }).click();
  check(await waitText(page, 'Ludexa is for invited players. Sign in with the account you were invited with.'), 'signed out');
  check(native.state.session === 'signed-out', 'the native session was told to sign out');
  await page.goto(`${base}/stats`);
  check(await waitText(page, 'Sign in to play'), 'signed out, the phone shows the sign-in screen');
  // Signing in again as the same account finds every game still on this phone.
  await page.goto(`${base}/account?next=%2Fstats`);
  await page.getByRole('button', { name: 'Sign in' }).click();
  native.state.session = 'signed-in';
  await page.waitForURL((url) => url.pathname === '/stats', { timeout: 15000 });
  const games = page.getByText('Games finished').locator('..');
  await games.filter({ hasText: /^[4-9]/ }).waitFor({ timeout: 5000 }).catch(() => undefined);
  const finished = (await games.textContent()) ?? '';
  check(/[4-9]/.test(finished), `every game is kept on this device (${finished.trim()})`);

  check(apiRequests.length === 0, `the page never requested the API (${apiRequests.length})`);
  check(errors.length === 0, `no page error (${errors.join('; ')})`);
  Object.assign(results, { apiRequests, messages: [...new Set(native.state.messages)], pushedResults, finished: finished.trim() });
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
console.log(failures.length === 0 ? `\nnative account e2e: all checks passed (screenshots in ${SHOTS})` : `\nnative account e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
