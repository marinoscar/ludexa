#!/usr/bin/env node
// The consumer shell, end to end, in a real headful Chromium (never headless:
// AGENTS.md). Run after `npm run build --workspace=web`:
//
//   npm run e2e:shell --workspace=web            # = xvfb-run -a node e2e/shell.e2e.mjs
//   BASE_URL=http://localhost:5310 SHOTS_DIR=/tmp/shots node e2e/shell.e2e.mjs   # on a desktop, against a running preview
//
// Needs Playwright with Chromium on the require path (`NODE_PATH=<dir>/node_modules`
// when it is installed globally); it is not a dependency of the app.
//
// What it proves, with every request to /api aborted AND counted (the count must be 0):
//  1. At 360, 390, 768, 1024 and 1440 px portrait and 640x360 / 844x390 landscape:
//     the library renders, Tally is played, left, resumed once and played to the
//     end; no horizontal overflow; no clipped text in the navigation or the status.
//  2. Once loaded, with the browser offline: SPA navigation and a whole game work
//     (a cold reload offline: e2e/pwa.e2e.mjs).
//  3. /account renders its optional sign-in offer (the only place that calls the API).
//  4. Cold start: navigation start to the library's first interactive render
//     (`ludexa:library-interactive`), CPU throttled 4x (a mid-range phone proxy).
// Screenshots and results.json go to SHOTS_DIR (default e2e/results/).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackupSync, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 5310);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results'));
const COLD_RUNS = Number(process.env.COLD_RUNS ?? 5);
mkdirSync(SHOTS, { recursive: true });

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
  process.exit(2);
}

const VIEWPORTS = [
  { name: '360-portrait', width: 360, height: 780 },
  { name: '390-portrait', width: 390, height: 844 },
  { name: '768-portrait', width: 768, height: 1024 },
  { name: '1024-portrait', width: 1024, height: 1366 },
  { name: '1440', width: 1440, height: 900 },
  { name: '640x360-landscape', width: 640, height: 360 },
  { name: '844x390-landscape', width: 844, height: 390 },
];

const failures = [];
const results = { viewports: {}, offline: null, account: null, coldStart: null };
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

/** Evidence only: a capture error retries once, then falls back to a viewport-sized shot. */
async function shot(page, options) {
  for (const opts of [options, options, { ...options, fullPage: false }]) {
    try {
      await page.screenshot(opts);
      return;
    } catch (error) {
      console.warn(`screenshot retry (${opts.path}): ${error.message.split('\n')[0]}`);
      await page.waitForTimeout(250);
    }
  }
  console.warn(`screenshot skipped: ${options.path}`);
}

/** A context that refuses and counts every request to /api. */
async function newContext(browser, viewport, base) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await signInDevice(context, base);
  const apiRequests = [];
  context.on('request', (request) => {
    // The shell's own background sync (backup, server game packs) is aborted like the rest, and not counted.
    if (new URL(request.url()).pathname.startsWith('/api') && !isBackupSync(request.url())) apiRequests.push(`${request.method()} ${request.url()}`);
  });
  await context.route('**/api/**', (route) => route.abort());
  return { context, apiRequests };
}

/** No horizontal overflow; no clipped label in the navigation or the status chip. */
async function checkLayout(page, label) {
  const layout = await page.evaluate(() => {
    const visible = (el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    };
    const labels = [...document.querySelectorAll('nav a, nav button, nav .MuiBottomNavigationAction-label, .MuiChip-label, header p')].filter(visible);
    const clipped = labels.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent);
    const small = [...document.querySelectorAll('nav a, header a, header button')]
      .filter(visible)
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.height < 47.5 || rect.width < 47.5;
      })
      .map((el) => `${el.textContent || el.getAttribute('aria-label')} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, clipped, small };
  });
  check(layout.scrollWidth <= layout.innerWidth, `${label}: no horizontal overflow (${layout.scrollWidth} <= ${layout.innerWidth})`);
  check(layout.clipped.length === 0, `${label}: no clipped navigation text${layout.clipped.length ? ` (${layout.clipped.join(', ')})` : ''}`);
  check(layout.small.length === 0, `${label}: touch targets at least 48 px${layout.small.length ? ` (${layout.small.join('; ')})` : ''}`);
  return layout;
}

const tally = (page) => page.getByRole('region', { name: 'Tally' });
const totalOf = async (page) => Number(await tally(page).locator('p[aria-live]').textContent());

/** Takes until the game ends (Tally always ends: the target is hit or overshot, or the numbers run out). */
async function playToEnd(page) {
  for (let i = 0; i < 20; i += 1) {
    if (await page.getByRole('button', { name: 'Play again' }).isVisible()) return true;
    await page.getByRole('button', { name: 'Take' }).click();
    await page.waitForTimeout(50);
  }
  return page.getByRole('button', { name: 'Play again' }).isVisible();
}

async function viewportRun(browser, base, viewport) {
  const { context, apiRequests } = await newContext(browser, { width: viewport.width, height: viewport.height }, base);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const tag = viewport.name;
  await page.goto(`${base}/`);
  await page.locator('article[data-game-id="test-game"]').waitFor();
  const layout = await checkLayout(page, `${tag} library`);
  // #189: every game card carries its tile picture, loaded from the bundle.
  const tiles = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('article[data-game-id]')];
    return cards.map((card) => {
      const img = card.querySelector('img[data-game-tile]');
      return { id: card.getAttribute('data-game-id'), ok: Boolean(img && img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().height > 40) };
    });
  });
  check(tiles.length >= 3 && tiles.every((t) => t.ok), `${tag}: every game card shows its tile (${tiles.map((t) => `${t.id}:${t.ok ? 'ok' : 'missing'}`).join(', ')})`);
  await shot(page, { path: join(SHOTS, `${tag}-library.png`), fullPage: true });

  await page.getByRole('link', { name: 'Play Tally' }).click();
  await page.getByRole('button', { name: 'Take' }).click();
  await page.waitForTimeout(100);
  const total = await totalOf(page);
  await checkLayout(page, `${tag} play`);
  await shot(page, { path: join(SHOTS, `${tag}-play.png`) });

  await page.getByRole('link', { name: 'Back to the library' }).click();
  const resume = page.getByRole('link', { name: 'Resume Tally, Classic' });
  await resume.waitFor();
  await checkLayout(page, `${tag} library with resume`);
  await shot(page, { path: join(SHOTS, `${tag}-library-resume.png`), fullPage: true });
  await resume.click();
  await tally(page).waitFor();
  await page.waitForFunction((expected) => Number(document.querySelector('[aria-label="Tally"] p[aria-live]')?.textContent) === expected, total);
  check((await totalOf(page)) === total, `${tag}: resume restores the game (total ${total})`);

  check(await playToEnd(page), `${tag}: Tally played to the end`);
  await shot(page, { path: join(SHOTS, `${tag}-finished.png`) });
  await page.getByRole('link', { name: 'Back to the library' }).click();
  await page.locator('article[data-game-id="test-game"]').waitFor();
  await page.waitForTimeout(200);
  check((await page.getByText('Pick up where you left off').count()) === 0, `${tag}: a finished game leaves the resume list`);

  for (const path of ['/stats', '/achievements', '/profiles', '/settings', '/games/test-game']) {
    await page.goto(`${base}${path}`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    await checkLayout(page, `${tag} ${path}`);
    if (viewport.name === '360-portrait' || viewport.name === '1440') await shot(page, { path: join(SHOTS, `${tag}${path.replaceAll('/', '-')}.png`), fullPage: true });
  }
  await page.goto(`${base}/stats`);
  const figure = page.getByText('Games finished').locator('xpath=preceding-sibling::*[1]');
  await page.waitForFunction((el) => el?.textContent !== '0', await figure.elementHandle(), { timeout: 3000 }).catch(() => undefined);
  const finished = await figure.textContent();
  check(finished === '1', `${tag}: the result was recorded once (${finished})`);
  check(errors.length === 0, `${tag}: no page errors${errors.length ? ` (${errors.join('; ')})` : ''}`);
  check(apiRequests.length === 0, `${tag}: no request to /api${apiRequests.length ? ` (${apiRequests.join(', ')})` : ''}`);
  results.viewports[tag] = { ...layout, apiRequests: apiRequests.length, total };
  await context.close();
}

async function offlineRun(browser, base) {
  const { context, apiRequests } = await newContext(browser, { width: 390, height: 844 }, base);
  const page = await context.newPage();
  await page.goto(`${base}/`);
  await page.locator('article[data-game-id="test-game"]').waitFor();
  await page.waitForLoadState('networkidle');
  const failed = [];
  // The browser's own favicon fetches on navigation are not the page's (the PWA's precache, #9, covers them).
  page.on('requestfailed', (request) => {
    if (!/\/(favicon\.svg|icons\/favicon-32\.png)$/.test(new URL(request.url()).pathname)) failed.push(request.url());
  });
  await context.setOffline(true);
  const nav = page.getByRole('navigation', { name: 'Main' }).filter({ visible: true });
  for (const name of ['Stats', 'Achievements', 'Profiles', 'Settings', 'Library']) {
    await nav.getByRole('link', { name }).click();
    await page.getByRole('heading', { level: 1, name: name === 'Library' ? 'Library' : name }).waitFor();
  }
  await page.getByRole('link', { name: 'Play Tally' }).click();
  await page.getByRole('button', { name: 'Take' }).waitFor({ timeout: 5000 });
  const played = await playToEnd(page);
  await shot(page, { path: join(SHOTS, 'offline-390-finished.png') });
  check(played, 'offline: SPA navigation and a whole game of Tally work after the first load');
  check(failed.length === 0, `offline: no request was attempted${failed.length ? ` (${failed.join(', ')})` : ''}`);
  check(apiRequests.length === 0, 'offline: no request to /api');
  results.offline = { played, failedRequests: failed };
  await context.close();
}

async function accountRun(browser, base) {
  // A device that never signed in (#137): every page is the sign-in screen, and Sign in leads to Settings → Account.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await context.route('**/api/**', (route) => route.abort());
  const page = await context.newPage();
  await page.goto(`${base}/play/test-game`);
  await page.getByRole('heading', { name: 'Sign in to play' }).waitFor();
  check((await page.getByRole('region', { name: 'Tally' }).count()) === 0, 'a device that never signed in: no game, only the sign-in screen');
  await shot(page, { path: join(SHOTS, 'sign-in-required-390.png') });
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('heading', { level: 1, name: 'Account' }).waitFor();
  check(new URL(page.url()).search === '?next=%2F', `Sign in opens Settings → Account with next=/ (${new URL(page.url()).search})`);
  const offer = await page
    .getByText('Ludexa is for invited players. Sign in with the account you were invited with.')
    .waitFor({ timeout: 10000 })
    .then(() => true, () => false);
  check(offer, '/account asks for sign-in (API unreachable: no error)');
  await shot(page, { path: join(SHOTS, 'account-390.png') });
  await page.goto(`${base}/admin`);
  await page.waitForURL((url) => !url.pathname.startsWith('/admin'), { timeout: 10000 });
  check(true, `/admin without a session leaves administration (${new URL(page.url()).pathname})`);
  results.account = { offer, adminRedirect: new URL(page.url()).pathname };
  await context.close();
}

async function coldStart(browser, base) {
  const read = (page) =>
    page.evaluate(() => {
      const mark = performance.getEntriesByName('ludexa:library-interactive')[0];
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      return { interactiveMs: Math.round(mark.startTime), fcpMs: fcp ? Math.round(fcp.startTime) : null };
    });
  const first = [];
  const repeat = [];
  for (let i = 0; i < COLD_RUNS; i += 1) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await signInDevice(context, base);
    await context.route('**/api/**', (route) => route.abort());
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // Signing the device in loaded the app once: a cold start starts from an empty HTTP cache.
    await cdp.send('Network.clearBrowserCache');
    await page.goto(`${base}/`);
    await page.waitForFunction(() => performance.getEntriesByName('ludexa:library-interactive').length > 0);
    first.push(await read(page));
    // A repeat launch: assets come from the HTTP cache, as the APK reads them from its own files.
    await page.reload();
    await page.waitForFunction(() => performance.getEntriesByName('ludexa:library-interactive').length > 0);
    repeat.push(await read(page));
    await context.close();
  }
  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  results.coldStart = {
    cpuThrottling: 4,
    runs: COLD_RUNS,
    firstVisit: { medianInteractiveMs: median(first.map((r) => r.interactiveMs)), medianFcpMs: median(first.map((r) => r.fcpMs)), runs: first },
    repeatLaunch: { medianInteractiveMs: median(repeat.map((r) => r.interactiveMs)), medianFcpMs: median(repeat.map((r) => r.fcpMs)), runs: repeat },
  };
  const { firstVisit, repeatLaunch } = results.coldStart;
  console.log(`cold start (CPU 4x): first visit median ${firstVisit.medianInteractiveMs} ms (FCP ${firstVisit.medianFcpMs}), repeat launch median ${repeatLaunch.medianInteractiveMs} ms (FCP ${repeatLaunch.medianFcpMs})`);
  check(repeatLaunch.medianInteractiveMs < 2000, `cold start: library interactive within 2 s on a repeat launch (${repeatLaunch.medianInteractiveMs} ms)`);
}

const preview = await startPreview();
// Headful, always (AGENTS.md: never a headless browser). Under CI or a container, run it in xvfb-run.
const browser = await chromium.launch({ headless: false });
try {
  for (const viewport of VIEWPORTS) await viewportRun(browser, preview.base, viewport);
  await offlineRun(browser, preview.base);
  await accountRun(browser, preview.base);
  await coldStart(browser, preview.base);
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.error(error);
} finally {
  await browser.close();
  preview.stop();
  writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ ...results, failures }, null, 2)}\n`);
}
console.log(failures.length === 0 ? `\nshell e2e: all checks passed (screenshots in ${SHOTS})` : `\nshell e2e: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
