#!/usr/bin/env node
// The PWA's offline precache (#9), end to end, in a real headful Chromium
// (never headless: AGENTS.md). Run after `npm run build --workspace=web`:
//
//   npm run e2e:pwa --workspace=web          # = xvfb-run -a node e2e/pwa.e2e.mjs
//
// Needs Playwright with Chromium on the require path (`NODE_PATH=<dir>/node_modules`).
//
// It serves dist/ from its own small server (SPA fallback, the platform's
// production CSP header from infra/nginx/csp.conf, no-cache on /sw.js as nginx
// does), which it can take DOWN (every connection destroyed) and switch to a
// second build. "Offline" below is both: the browser context offline AND the
// server down, so nothing can come from the network, also not to the worker.
// Every request to /api is refused and counted (must be 0).
//
//  1. First load: "Offline ready" appears only once every URL of the build's
//     precache manifest is in Cache Storage (checked independently, from the
//     manifest in dist/sw.js), and not while one file is still downloading.
//     Timing: navigation to "Offline ready", in results.json.
//  2. OFF-09: offline, a cold launch (a new page) shows the library and plays
//     every registered game, none of them opened before; a deep link works too.
//  3. Installability: Chrome reports no installability error (CDP
//     Page.getInstallabilityErrors, the check Lighthouse uses).
//  4. OFF-10 eviction: the cache deleted while offline: the status leaves
//     "Offline ready" at once, the saved game is still there; back online the
//     worker refills the cache and "Offline ready" returns.
//  5. OFF-10 storage denied (IndexedDB refused): a sign-in could not be
//     remembered (#137), so the app says how to fix the browser; never
//     "Offline ready", no game.
//  6. Failed precache (one game chunk answers 500): never "Offline ready";
//     once the file is back and the device is online, the install is retried
//     and "Offline ready" appears.
//  7. Update across two builds: with a game in progress, build B is published
//     and activates; the open game keeps running (no reload, it still plays and
//     loads its chunks), and B applies on the next launch, offline too, with
//     the progress kept. The old build's cache stays until B's is complete.
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/pwa/).
//
// Against a deployment (#16): BASE_URL=https://<address> runs steps 1-3 (first
// load, OFF-09, installability) against that origin as it is served (its nginx,
// its CSP, its sw.js and precache manifest), from a clean browser profile, and
// skips 4-7, which need to break or swap the server. "Offline" is then the
// browser context offline (the deployment stays up), and "nothing reached the
// network" counts every request not answered by the service worker. dist/ is
// not needed:
//
//   BASE_URL=https://<address> npm run e2e:pwa --workspace=web
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(WEB, 'dist');
const PORT = Number(process.env.PORT ?? 5320);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results'), 'pwa');
/** A deployment to test instead of the local dist/ (no trailing slash), or undefined. */
const BASE_URL = process.env.BASE_URL ? process.env.BASE_URL.replace(/\/+$/, '') : undefined;
if (BASE_URL !== undefined && !/^https?:\/\/[^/]+$/.test(BASE_URL)) {
  console.error(`BASE_URL must be an origin such as https://games.example.test (got ${BASE_URL})`);
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
  process.exit(2);
}
if (BASE_URL === undefined && !existsSync(join(DIST, 'sw.js'))) {
  console.error(`${DIST}/sw.js is missing: run npm run build --workspace=web first`);
  process.exit(2);
}

const failures = [];
const results = {};
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

/** The precache manifest the build prepended to sw.js (build-config/precache.ts). */
function manifestOf(dir) {
  return manifestFrom(readFileSync(join(dir, 'sw.js'), 'utf8'), dir);
}

function manifestFrom(sw, dir) {
  const prefix = 'self.__LUDEXA_PRECACHE__=';
  if (!sw.startsWith(prefix)) throw new Error(`${dir}/sw.js has no precache manifest`);
  return JSON.parse(sw.slice(prefix.length, sw.indexOf('\n')).replace(/;$/, ''));
}

/**
 * Build B: build A with a marker in index.html and a new version. In the
 * product any change to any file gives a new version (a content hash); the
 * marker is the change here, and the version follows from it.
 */
function makeBuildB() {
  const dir = mkdtempSync(join(tmpdir(), 'ludexa-build-b-'));
  cpSync(DIST, dir, { recursive: true });
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  writeFileSync(join(dir, 'index.html'), html.replace('<head>', '<head>\n    <meta name="ludexa-e2e-build" content="B" />'));
  const a = manifestOf(DIST);
  const sw = readFileSync(join(dir, 'sw.js'), 'utf8');
  const b = { ...a, version: `${a.version.slice(0, 12)}e2eb` };
  writeFileSync(join(dir, 'sw.js'), `self.__LUDEXA_PRECACHE__=${JSON.stringify(b)};${sw.slice(sw.indexOf('\n'))}`);
  return dir;
}

/** The platform's production page CSP (infra/nginx/csp.conf, default policy, no app extras). */
function platformCsp() {
  const conf = readFileSync(join(WEB, '..', '..', 'infra', 'nginx', 'csp.conf'), 'utf8');
  const line = conf.split('\n').find((l) => /^\s*default\s+"default-src/.test(l));
  if (!line) throw new Error('no default policy in infra/nginx/csp.conf');
  return line.replace(/^\s*default\s+"/, '').replace(/";\s*$/, '').replace(/\$csp_\w+/g, '');
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function startServer() {
  const state = { root: DIST, down: false, fail: new Set(), delay: new Map(), log: [] };
  const csp = platformCsp();
  const sockets = new Set();
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    state.log.push({ path, down: state.down });
    if (state.down) {
      req.socket.destroy();
      return;
    }
    if (path.startsWith('/api')) {
      res.writeHead(503).end();
      return;
    }
    if (state.fail.has(path)) {
      res.writeHead(500).end('e2e: failed on purpose');
      return;
    }
    let file = normalize(join(state.root, path));
    if (!file.startsWith(state.root) || !existsSync(file) || statSync(file).isDirectory()) file = join(state.root, 'index.html');
    const ext = extname(file);
    const headers = { 'Content-Type': TYPES[ext] ?? 'application/octet-stream', 'Content-Security-Policy': csp };
    headers['Cache-Control'] = /\/assets\//.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache';
    const send = () => res.writeHead(200, headers).end(readFileSync(file));
    const wait = state.delay.get(path);
    if (wait) {
      state.delay.delete(path);
      setTimeout(send, wait);
    } else send();
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    if (state.down) socket.destroy();
  });
  return new Promise((ok) =>
    server.listen(PORT, () =>
      ok({
        base: `http://localhost:${PORT}`,
        state,
        setDown(down) {
          state.down = down;
          if (down) for (const socket of sockets) socket.destroy();
        },
        stop: () => new Promise((done) => server.close(done)),
      }),
    ),
  );
}

async function shot(page, name) {
  try {
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  } catch (error) {
    console.warn(`screenshot skipped (${name}): ${error.message.split('\n')[0]}`);
  }
}

/** A context that refuses and counts every request to /api, and records page errors. */
async function newContext(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  await signedInFresh(context);
  const apiRequests = [];
  const errors = [];
  context.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api')) apiRequests.push(`${request.method()} ${request.url()}`);
  });
  if (deployment) {
    // No server log to read: every request the service worker did not answer went to the network.
    const record = (request, viaNetwork) => {
      if (viaNetwork) deployment.state.log.push({ path: new URL(request.url()).pathname, down: deployment.state.down });
    };
    context.on('requestfinished', (request) =>
      request.response().then(
        (response) => record(request, !response?.fromServiceWorker()),
        () => undefined, // the page or worker closed first: nothing to read
      ),
    );
    context.on('requestfailed', (request) => record(request, true));
  }
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(String(error))));
  await context.route('**/api/**', (route) => route.abort());
  return { context, apiRequests, errors };
}

/**
 * Signs the context's device in (#137: playing needs a sign-in), then puts the
 * browser back to a first visit for everything the PWA checks: no service
 * worker, no cache storage and an empty HTTP cache. Only the device's account
 * record stays, as after a real sign-in.
 */
async function signedInFresh(context) {
  await signInDevice(context, server.base);
  const page = await context.newPage();
  await page.goto(`${server.base}/manifest.webmanifest`);
  await page.evaluate(async () => {
    for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
    for (const key of await caches.keys()) await caches.delete(key);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.clearBrowserCache');
  await page.close();
}

const statusOf = (page) => page.locator('[role="status"][data-status]').first().getAttribute('data-status');
const waitForStatus = (page, status, timeout = 60_000) =>
  page.waitForFunction((s) => document.querySelector('[role="status"][data-status]')?.getAttribute('data-status') === s, status, { timeout });

/** Records every status the chip shows, with its time since navigation start. */
const TIMELINE_SCRIPT = () => {
  window.__statusTimeline = [];
  let last = null;
  const sample = () => {
    const s = document.querySelector('[role="status"][data-status]')?.getAttribute('data-status') ?? null;
    if (s !== last) {
      last = s;
      window.__statusTimeline.push({ status: s, at: Math.round(performance.now()) });
    }
  };
  setInterval(sample, 20);
};

/** Whether every URL of the manifest is in its version's cache, checked from the page. */
const cacheComplete = (page, manifest) =>
  page.evaluate(async ({ version, urls }) => {
    const name = `ludexa-precache-${version}`;
    if (!(await caches.has(name))) return { complete: false, missing: urls.length };
    const cache = await caches.open(name);
    const missing = [];
    for (const url of urls) if (!(await cache.match(url))) missing.push(url);
    return { complete: missing.length === 0, missing: missing.length, first: missing[0] };
  }, manifest);

/** Every registered game's Play link on the library. */
async function gamesOnLibrary(page) {
  await page.locator('article[data-game-id]').first().waitFor();
  return page.$$eval('article[data-game-id] a[aria-label^="Play "]', (links) => links.map((a) => a.getAttribute('aria-label').slice('Play '.length)));
}

async function playTallyToEnd(page) {
  for (let i = 0; i < 20; i += 1) {
    if (await page.getByRole('button', { name: 'Play again' }).isVisible()) return true;
    await page.getByRole('button', { name: 'Take' }).click();
    await page.waitForTimeout(50);
  }
  return page.getByRole('button', { name: 'Play again' }).isVisible();
}

/**
 * Retro Adventure offline (#97): the legacy engine, the view and the bundled practice pack come from
 * the precache only. The canvas appears, the pack is the practice pack and the hero runs right.
 */
async function playRetroAdventure(page) {
  const stage = page.locator('[data-adventure-stage]');
  const ready = await page
    .waitForFunction(() => (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '', null, { timeout: 60_000 })
    .then(() => true, () => false);
  if (!ready || !(await stage.locator('canvas').count())) return false;
  const pack = await page.locator('[data-pack]').first().getAttribute('data-pack');
  const hero = async () => JSON.parse((await stage.getAttribute('data-hero')) || '{}');
  const start = await hero();
  await stage.focus();
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1500);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(300);
  const moved = await hero();
  return pack === 'ludexa-practice' && (moved.x !== start.x || moved.room !== start.room);
}

const skipsLeft = async (page) => Number((await page.getByRole('region', { name: 'Tally' }).getByText(/skips left/).textContent()).match(/skips left (\d+)/)[1]);
const tallyTotal = async (page) => Number(await page.getByRole('region', { name: 'Tally' }).locator('p[aria-live]').textContent());

async function goOffline(server, context, offline) {
  await context.setOffline(offline);
  server.setDown(offline);
}

/** A deployment stands in for the local server: it is never taken down, and its log is filled by newContext. */
function deploymentServer(base) {
  const state = { root: null, down: false, fail: new Set(), delay: new Map(), log: [] };
  return {
    base,
    state,
    setDown(down) {
      state.down = down;
    },
    stop: async () => undefined,
  };
}

async function fetchManifest(base) {
  const res = await fetch(`${base}/sw.js`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${base}/sw.js answered ${res.status}`);
  return manifestFrom(await res.text(), base);
}

/** 1 + 2 + 3: first load, honest timing, installability, then a cold launch offline playing every game. */
async function firstLoadAndOffline(browser, server, manifest) {
  const { context, apiRequests, errors } = await newContext(browser);
  await context.addInitScript(TIMELINE_SCRIPT);
  // One file of the build answers slowly, so there is a window in which the precache is incomplete.
  const slow = manifest.urls.find((url) => url.endsWith('icon-512.png')) ?? manifest.urls[0];
  if (!deployment) server.state.delay.set(slow, 2500);
  const page = await context.newPage();
  const started = Date.now();
  await page.goto(`${server.base}/`);
  await page.locator('article[data-game-id]').first().waitFor();
  const libraryMs = Date.now() - started;
  const before = await statusOf(page);
  await waitForStatus(page, 'offline-ready');
  const readyMs = Date.now() - started;
  const atReady = await cacheComplete(page, manifest);
  const timeline = await page.evaluate(() => window.__statusTimeline);
  const sawNotReadyFirst = timeline.length > 0 && timeline[0].status !== 'offline-ready';
  if (deployment) {
    // The deployment's files cannot be slowed down from here, so the window before "Offline ready" may be too short to see.
    console.log(`info first load: status ${before} at the library, then ${timeline.map((t) => t.status).join(' -> ')}`);
  } else {
    check(before !== 'offline-ready', `first load: not "Offline ready" while ${slow} is still downloading (status ${before})`);
    check(sawNotReadyFirst, `first load: the status said "${timeline[0]?.status}" before "Offline ready"`);
  }
  check(atReady.complete, `first load: "Offline ready" only with every one of ${manifest.urls.length} URLs cached (missing ${atReady.missing})`);
  console.log(`timing: library ${libraryMs} ms, "Offline ready" ${readyMs} ms after navigation${deployment ? ` (${server.base})` : ' (one file delayed 2500 ms)'}`);
  await shot(page, 'first-load-offline-ready');

  const cdp = await context.newCDPSession(page);

  // 2. OFF-09: offline, cold launch, every game. The HTTP cache is cleared first: only the precache may answer.
  await cdp.send('Network.clearBrowserCache');
  await page.close();
  await goOffline(server, context, true);
  const logFrom = server.state.log.length;
  // The counter's own sanity: the online first load did reach the network.
  if (deployment) console.log(`info ${logFrom} request(s) went to the network before going offline`);
  const cold = await context.newPage();
  await cold.goto(`${server.base}/`);
  const games = await gamesOnLibrary(cold);
  await waitForStatus(cold, 'offline-ready', 10_000).catch(() => undefined);
  check((await statusOf(cold)) === 'offline-ready', 'OFF-09: offline cold launch still says "Offline ready"');
  for (const name of games) {
    await cold.getByRole('link', { name: `Play ${name}` }).click();
    const opened = await cold
      .getByRole('region', { name })
      .waitFor({ timeout: 10_000 })
      .then(() => true, () => false);
    check(opened, `OFF-09: offline cold launch opens ${name} (never opened before)`);
    if (name === 'Tally') check(await playTallyToEnd(cold), 'OFF-09: Tally played to the end offline');
    if (name === 'Retro Adventure') check(await playRetroAdventure(cold), 'OFF-09: Retro Adventure starts its practice pack offline and the hero runs (#97)');
    await shot(cold, `offline-cold-${name.toLowerCase()}`);
    await cold.getByRole('link', { name: 'Back to the library' }).click();
    await cold.locator('article[data-game-id]').first().waitFor();
  }
  await cold.goto(`${server.base}/stats`);
  await cold.getByRole('heading', { level: 1, name: 'Stats' }).waitFor();
  check(true, 'OFF-09: an offline cold deep link (/stats) renders');
  const reached = server.state.log.slice(logFrom).filter((entry) => !/\/(favicon\.svg|icons\/favicon-32\.png)$/.test(entry.path));
  check(reached.length === 0, `OFF-09: nothing reached the network while offline${reached.length ? ` (${reached.map((e) => e.path).join(', ')})` : ''}`);
  check(errors.length === 0, `first load + offline: no page errors${errors.length ? ` (${errors.join('; ')})` : ''}`);
  const leaked = apiRequests.filter((request) => !isBackupSync(request.split(' ')[1]));
  check(leaked.length === 0, `first load + offline: no request to /api besides the app's backup sync${leaked.length ? ` (${leaked.join(', ')})` : ''}`);
  await goOffline(server, context, false);
  results.firstLoad = { libraryMs, offlineReadyMs: readyMs, delayedFile: slow, delayMs: 2500, timeline, precachedUrls: manifest.urls.length, games };
  await context.close();
}

/**
 * 3. Installability, as Chrome itself judges it. A regular (persistent) profile:
 * Chrome never offers to install from an incognito-like context.
 */
async function installability(server) {
  const profile = mkdtempSync(join(tmpdir(), 'ludexa-profile-'));
  const context = await chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 1280, height: 800 } });
  await signedInFresh(context);
  try {
    await context.route('**/api/**', (route) => route.abort());
    const page = await context.newPage();
    await page.goto(`${server.base}/`);
    await waitForStatus(page, 'offline-ready');
    const cdp = await context.newCDPSession(page);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    check(installabilityErrors.length === 0, `installable: Chrome reports no installability error${installabilityErrors.length ? ` (${JSON.stringify(installabilityErrors)})` : ''}`);
    const fields = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
    check(fields.display === 'standalone' && fields.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'), 'installable: the manifest is standalone with 512 px icons (any and maskable)');
    results.installability = { installabilityErrors, manifest: { name: fields.name, display: fields.display, start_url: fields.start_url, icons: fields.icons.length } };
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

/** 4. OFF-10: the cache evicted while offline, then refilled online. */
async function eviction(browser, server, manifest) {
  const { context, errors } = await newContext(browser);
  const page = await context.newPage();
  await page.goto(`${server.base}/`);
  await waitForStatus(page, 'offline-ready');
  await page.getByRole('link', { name: 'Play Tally' }).click();
  await page.getByRole('button', { name: 'Take' }).click();
  await page.waitForTimeout(150);
  const total = await tallyTotal(page);
  await page.getByRole('link', { name: 'Back to the library' }).click();
  await page.getByRole('link', { name: 'Resume Tally, Classic' }).waitFor();

  await goOffline(server, context, true);
  await page.evaluate(async () => {
    for (const name of await caches.keys()) await caches.delete(name);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const left = await waitForStatus(page, 'saved-on-device', 10_000).then(() => true, () => false);
  check(left, 'OFF-10 evicted: the status leaves "Offline ready" at once ("Saved on this device")');
  await shot(page, 'evicted-offline');
  const resume = page.getByRole('link', { name: 'Resume Tally, Classic' });
  check(await resume.isVisible(), 'OFF-10 evicted: the saved game is still there');

  await goOffline(server, context, false);
  const back = await waitForStatus(page, 'offline-ready', 60_000).then(() => true, () => false);
  const after = await cacheComplete(page, manifest);
  check(back && after.complete, `OFF-10 recovery: back online, the cache is refilled and "Offline ready" returns (missing ${after.missing})`);
  await resume.click();
  await page.getByRole('region', { name: 'Tally' }).waitFor();
  await page.waitForFunction((expected) => Number(document.querySelector('[aria-label="Tally"] p[aria-live]')?.textContent) === expected, total, { timeout: 5000 }).catch(() => undefined);
  check((await tallyTotal(page)) === total, `OFF-10: progress survived the eviction (total ${total})`);
  check(errors.length === 0, `eviction: no page errors${errors.length ? ` (${errors.join('; ')})` : ''}`);
  results.eviction = { left, back, total };
  await context.close();
}

/** 5. OFF-10: IndexedDB denied: never "Offline ready", the game still plays. */
async function storageDenied(browser, server, manifest) {
  const { context } = await newContext(browser);
  await context.addInitScript(TIMELINE_SCRIPT);
  await context.addInitScript(() => {
    const refuse = () => {
      throw new DOMException('The user denied permission to access the database.', 'SecurityError');
    };
    Object.defineProperty(window.indexedDB, 'open', { value: refuse, configurable: true });
  });
  const page = await context.newPage();
  await page.goto(`${server.base}/`);
  // A sign-in could not be remembered (#137): the device says how to fix it instead of offering play or sign-in.
  await page.getByRole('heading', { name: "Ludexa can't store anything in this browser" }).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  const timeline = await page.evaluate(() => window.__statusTimeline);
  check(true, 'OFF-10 storage denied: says "Ludexa can\'t store anything in this browser", with how to fix it');
  check(!timeline.some((t) => t.status === 'offline-ready'), 'OFF-10 storage denied: never claimed "Offline ready"');
  check((await page.getByRole('article', { name: 'Tally' }).count()) === 0, 'OFF-10 storage denied: no game and no sign-in offered (it could not be remembered)');
  await shot(page, 'storage-denied');
  results.storageDenied = { timeline };
  await context.close();
}

/** 6. One file of the build fails: never "Offline ready"; fixed and online again, it recovers. */
async function failedPrecache(browser, server, manifest) {
  // A chunk the library never loads itself (the lazily loaded account area), so only the precache sees it fail.
  const broken = manifest.urls.find((url) => /\/assets\/AccountApp-.*\.js$/.test(url)) ?? manifest.urls.find((url) => url.endsWith('.png'));
  server.state.fail.add(broken);
  const { context } = await newContext(browser);
  await context.addInitScript(TIMELINE_SCRIPT);
  const page = await context.newPage();
  await page.goto(`${server.base}/`);
  await page.locator('article[data-game-id]').first().waitFor();
  // The install fails: the registration ends with no installing and no active worker.
  await page.waitForFunction(async () => {
    const r = await navigator.serviceWorker.getRegistration('/');
    return r !== undefined && !r.installing && !r.active && !r.waiting;
  }, null, { timeout: 30_000, polling: 250 });
  await page.waitForTimeout(500);
  const timeline = await page.evaluate(() => window.__statusTimeline);
  check(!timeline.some((t) => t.status === 'offline-ready'), `failed precache (${broken} answers 500): never "Offline ready"`);
  await shot(page, 'precache-failed');
  server.state.fail.delete(broken);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const recovered = await waitForStatus(page, 'offline-ready', 60_000).then(() => true, () => false);
  check(recovered && (await cacheComplete(page, manifest)).complete, 'failed precache recovery: back online, the install is retried and "Offline ready" appears');
  results.failedPrecache = { broken, timeline, recovered };
  await context.close();
}

/** 7. A new build while a game is open: the game keeps running; B applies on the next launch. */
async function update(browser, server, manifestA, dirB) {
  const manifestB = manifestOf(dirB);
  const { context, errors } = await newContext(browser);
  const page = await context.newPage();
  await page.goto(`${server.base}/`);
  await waitForStatus(page, 'offline-ready');
  // A fresh game, one Skip: Skip never ends a game, so it is still in progress after the update.
  await page.getByRole('link', { name: 'Play Tally' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.waitForTimeout(150);
  const before = await skipsLeft(page);
  await page.evaluate(() => {
    window.__sameDocument = true;
  });

  server.state.root = dirB;
  const activated = await page.evaluate(async (versionB) => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    await registration.update();
    for (let i = 0; i < 600; i += 1) {
      if ((await caches.keys()).includes(`ludexa-precache-${versionB}`) && registration.active && !registration.installing && !registration.waiting) {
        const sw = await (await fetch('/sw.js', { cache: 'no-store' })).text();
        if (sw.includes(versionB)) return true;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  }, manifestB.version);
  check(activated, 'update: build B precached and activated while the game is open');
  const keys = await page.evaluate(() => caches.keys());
  check(keys.includes(`ludexa-precache-${manifestA.version}`) && keys.includes(`ludexa-precache-${manifestB.version}`), `update: the old build's cache is kept beside the new one (${keys.join(', ')})`);
  check((await cacheComplete(page, manifestB)).complete, "update: build B's cache is complete");

  const same = await page.evaluate(() => window.__sameDocument === true);
  const stillA = (await page.locator('meta[name="ludexa-e2e-build"]').count()) === 0;
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.waitForTimeout(150);
  const after = await skipsLeft(page);
  const total = await tallyTotal(page);
  check(same && stillA, 'update: the open game was not reloaded or interrupted (still build A)');
  check(after === before - 1, `update: the open game keeps playing (skips left ${before} -> ${after})`);
  await page.getByRole('link', { name: 'Back to the library' }).click();
  await page.getByRole('link', { name: 'Resume Tally, Classic' }).waitFor();
  check(true, 'update: build A still navigates its own routes after B activated');
  await shot(page, 'update-old-page');

  // Next launch: offline, a new page, the HTTP cache cleared: build B, the progress kept.
  await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
  await page.close();
  await goOffline(server, context, true);
  const next = await context.newPage();
  await next.goto(`${server.base}/`);
  await next.locator('article[data-game-id]').first().waitFor();
  check((await next.locator('meta[name="ludexa-e2e-build"]').count()) === 1, 'update: the next launch runs build B (offline)');
  await next.getByRole('link', { name: 'Resume Tally, Classic' }).click();
  await next.getByRole('region', { name: 'Tally' }).waitFor();
  await next.waitForFunction((expected) => new RegExp(`skips left ${expected}\\b`).test(document.querySelector('[aria-label="Tally"]')?.textContent ?? ''), after, { timeout: 5000 }).catch(() => undefined);
  check((await skipsLeft(next)) === after && (await tallyTotal(next)) === total, `update: the game in progress resumes in build B (skips left ${after}, total ${total})`);
  check(await playTallyToEnd(next), 'update: build B plays the game to the end offline');
  await shot(next, 'update-next-launch');
  check(errors.length === 0, `update: no page errors${errors.length ? ` (${errors.join('; ')})` : ''}`);
  await goOffline(server, context, false);
  server.state.root = DIST;
  results.update = { versionA: manifestA.version, versionB: manifestB.version, cachesAfterUpdate: keys, skipsLeft: { before, after }, total };
  await context.close();
}

const deployment = BASE_URL === undefined ? undefined : deploymentServer(BASE_URL);
const server = deployment ?? (await startServer());
const manifest = deployment ? await fetchManifest(BASE_URL) : manifestOf(DIST);
const dirB = deployment ? undefined : makeBuildB();
if (deployment) console.log(`against ${BASE_URL}: build ${manifest.version}, ${manifest.urls.length} precached URLs; steps 4-7 need a local server and are skipped`);
// Headful, always (AGENTS.md: never a headless browser). Under CI or a container, run it in xvfb-run.
const browser = await chromium.launch({ headless: false });
try {
  const steps = [() => firstLoadAndOffline(browser, server, manifest), () => installability(server)];
  if (!deployment)
    steps.push(
      () => eviction(browser, server, manifest),
      () => storageDenied(browser, server, manifest),
      () => failedPrecache(browser, server, manifest),
      () => update(browser, server, manifest, dirB),
    );
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(String(error?.stack ?? error));
      console.error(error);
      server.setDown(false);
      server.state.fail.clear();
      server.state.root = DIST;
    }
  }
} finally {
  await browser.close();
  await server.stop();
  if (dirB) rmSync(dirB, { recursive: true, force: true });
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ ...(deployment ? { baseUrl: BASE_URL, buildVersion: manifest.version } : {}), ...results, failures }, null, 2)}\n`);
}
console.log(failures.length === 0 ? `\npwa e2e: all checks passed (evidence in ${SHOTS})` : `\npwa e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
