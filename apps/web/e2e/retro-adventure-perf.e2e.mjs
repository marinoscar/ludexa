#!/usr/bin/env node
// PERF-01 (#99): Retro Adventure's performance, measured in a real headful Chromium (never headless:
// AGENTS.md) against the production build (apps/web/dist) with the platform's production CSP.
// Run after `npm run build --workspace=web`:
//
//   npm run e2e:retro-adventure-perf --workspace=web     # = xvfb-run -a node e2e/retro-adventure-perf.e2e.mjs
//
// Needs Playwright with Chromium on the require path (`NODE_PATH=<dir>/node_modules`).
//
// Two profiles. Neither is a physical device, and results.json says so:
//   - desktop: 1280×800, no throttling;
//   - midrange (emulated): 412×915 touch, 4× CPU throttling (Chrome DevTools' "mid-tier mobile").
// For each it measures:
//   - library launch: navigation until the Retro Adventure card is on screen;
//   - first game ready: the Play link until the canvas shows a hero (practice pack, cold HTTP cache);
//   - frame timing: requestAnimationFrame intervals over 5 s of running (p50, p95, effective fps);
//   - input latency: keydown until the hero's action changes, 30 presses (p50, p95);
//   - heap after 20 open/close cycles of the game: JS heap after a forced GC, against the first cycle;
//   - background pause: the campaign clock does not advance while the tab is hidden.
// The targets (spec §10): first game ready < 3 s (modern) / < 5 s (midrange), input p95 ≤ 120 ms. The run
// fails when a measurement cannot be taken, when the game leaks (heap growth over 25 % from cycle 6 to cycle 20) or the
// clock runs in the background. A missed latency or load target is reported as a deviation, not a failure:
// a container with software rendering is not the device the target is for.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(WEB, 'dist');
const PORT = Number(process.env.PORT ?? 5322);
const OUT = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'retro-adventure-perf'));
mkdirSync(OUT, { recursive: true });
if (!existsSync(join(DIST, 'index.html'))) {
  console.error('No apps/web/dist: run `npm run build --workspace=web` first.');
  process.exit(1);
}

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright');

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failures.push(label);
};

function platformCsp() {
  const conf = readFileSync(join(WEB, '..', '..', 'infra', 'nginx', 'csp.conf'), 'utf8');
  const line = conf.split('\n').find((l) => /^\s*default\s+"default-src/.test(l));
  if (!line) throw new Error('no default policy in infra/nginx/csp.conf');
  return line.replace(/^\s*default\s+"/, '').replace(/";\s*$/, '').replace(/\$csp_\w+/g, '');
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
function startServer() {
  const csp = platformCsp();
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.startsWith('/api')) return void res.writeHead(503).end();
    let file = normalize(join(DIST, path));
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': csp, 'Cache-Control': /\/assets\//.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache' };
    res.writeHead(200, headers).end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(PORT, () => ok({ base: `http://localhost:${PORT}`, stop: () => new Promise((d) => server.close(d)) })));
}

const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] * 10) / 10;
};
const heroReady = (page, timeout = 60_000) =>
  page.waitForFunction(() => (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '' && !!document.querySelector('[data-adventure-stage] canvas'), null, { timeout });
const card = (page) => page.locator('article[data-game-id="retro-adventure"]');

async function measure(browser, server, profile) {
  const context = await browser.newContext(profile.context);
  await signInDevice(context, server.base);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuThrottle });
  const result = { profile: profile.id, label: profile.label, cpuThrottle: profile.cpuThrottle, viewport: profile.context.viewport };

  // Library launch, then first game ready from the card's Play link (cold HTTP cache, no service worker yet).
  let t = Date.now();
  await page.goto(`${server.base}/`);
  await card(page).waitFor({ timeout: 60_000 });
  result.libraryLaunchMs = Date.now() - t;
  t = Date.now();
  await page.getByRole('link', { name: 'Play Retro Adventure' }).click();
  await heroReady(page);
  result.firstGameReadyMs = Date.now() - t;
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });

  // Frame timing over 5 s of running right.
  const stage = page.locator('[data-adventure-stage]');
  await stage.focus();
  const framePromise = page.evaluate(
    () =>
      new Promise((done) => {
        const gaps = [];
        let last = performance.now();
        const end = last + 5000;
        const tick = (now) => {
          gaps.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else done(gaps);
        };
        requestAnimationFrame(tick);
      }),
  );
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(2500);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(2500);
  await page.keyboard.up('ArrowLeft');
  const gaps = (await framePromise).slice(1);
  result.frameMs = { p50: percentile(gaps, 50), p95: percentile(gaps, 95), fps: Math.round((gaps.length / (gaps.reduce((a, b) => a + b, 0) / 1000)) * 10) / 10 };

  // Input latency: keydown (the event's own timestamp) until the hero's action changes.
  await page.evaluate(() => {
    const stageEl = document.querySelector('[data-adventure-stage]');
    window.__lat = { samples: [], pending: null };
    window.addEventListener('keydown', (e) => {
      if (!e.repeat && (e.code === 'ArrowRight' || e.code === 'ArrowLeft')) window.__lat.pending = { at: e.timeStamp, from: stageEl.getAttribute('data-hero-action') };
    }, true);
    new MutationObserver(() => {
      const p = window.__lat.pending;
      if (p && stageEl.getAttribute('data-hero-action') !== p.from) {
        window.__lat.samples.push(performance.now() - p.at);
        window.__lat.pending = null;
      }
    }).observe(stageEl, { attributes: true, attributeFilter: ['data-hero-action'] });
  });
  const standing = () => page.waitForFunction(() => /^(stand|turn)?$/.test(document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero-action') ?? ''), null, { timeout: 5000 }).catch(() => undefined);
  for (let i = 0; i < 30; i += 1) {
    await standing();
    await page.waitForTimeout(150);
    const key = i % 2 ? 'ArrowLeft' : 'ArrowRight';
    await page.keyboard.down(key);
    await page.waitForTimeout(350);
    await page.keyboard.up(key);
  }
  const latency = await page.evaluate(() => window.__lat.samples);
  result.inputLatencyMs = { samples: latency.length, p50: percentile(latency, 50), p95: percentile(latency, 95) };

  // Background pause: the campaign clock holds while the tab is hidden.
  const clock = async () => Number((await stage.getAttribute('data-clock-ms')) ?? 0);
  await page.waitForTimeout(1200);
  const other = await context.newPage();
  await other.goto('about:blank');
  await other.bringToFront();
  await page.waitForTimeout(500);
  const hiddenFrom = await clock();
  await page.waitForTimeout(3000);
  const hiddenTo = await clock();
  await page.bringToFront();
  await other.close();
  const hidden = await page.evaluate(() => document.visibilityState);
  result.backgroundPause = { clockAdvancedMs: hiddenTo - hiddenFrom, visibilityAfterReturn: hidden };

  // Heap after 20 open/close cycles (client-side navigation, as a player does).
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  };
  const heapSamples = [];
  for (let i = 0; i < 20; i += 1) {
    await page.getByRole('link', { name: 'Back to the library' }).click();
    await card(page).waitFor();
    if (i % 5 === 0 || i === 19) heapSamples.push(await heap());
    await page.getByRole('link', { name: 'Play Retro Adventure' }).click();
    await heroReady(page);
  }
  await page.getByRole('link', { name: 'Back to the library' }).click();
  await card(page).waitFor();
  // Cycles 1, 6, 11, 16 and 20. The first cycles warm caches (route chunks, the pack's decoded assets); a leak
  // keeps growing after them, so growth is measured from cycle 6 to cycle 20.
  const [first, warm, , , last] = heapSamples;
  result.heap = { samplesBytes: heapSamples, afterFirstCycleBytes: first, afterWarmupBytes: warm, afterTwentyCyclesBytes: last, growth: Math.round(((last - warm) / warm) * 1000) / 1000 };
  result.pageErrors = errors;
  await page.screenshot({ path: join(OUT, `${profile.id}-library.png`) });
  await context.close();
  return result;
}

const PROFILES = [
  { id: 'desktop', label: 'Desktop Chromium, 1280×800, no throttling', cpuThrottle: 1, readyTargetMs: 3000, context: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
  { id: 'midrange', label: 'Midrange emulation: 412×915 touch, 4× CPU throttling (not a device)', cpuThrottle: 4, readyTargetMs: 5000, context: { viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
];

const server = await startServer();
const browser = await chromium.launch({ headless: false });
const environment = { browser: `Chromium ${browser.version()}`, build: 'production (apps/web/dist)', display: process.env.DISPLAY ?? null, os: `${process.platform} ${process.arch}`, gpu: 'software rendering under xvfb (no GPU)', date: new Date().toISOString() };
const results = [];
try {
  for (const profile of PROFILES) {
    const r = await measure(browser, server, profile);
    results.push(r);
    check(r.pageErrors.length === 0, `${profile.id}: no page error (${r.pageErrors.join('; ').slice(0, 200)})`);
    check(Number.isFinite(r.firstGameReadyMs), `${profile.id}: first game ready in ${r.firstGameReadyMs} ms (target < ${profile.readyTargetMs} ms${r.firstGameReadyMs < profile.readyTargetMs ? '' : ': deviation, see results.json'})`);
    check(r.inputLatencyMs.samples >= 20, `${profile.id}: input latency measured (${r.inputLatencyMs.samples} samples, p50 ${r.inputLatencyMs.p50} ms, p95 ${r.inputLatencyMs.p95} ms; target p95 ≤ 120 ms${r.inputLatencyMs.p95 <= 120 ? '' : ': deviation'})`);
    check(r.frameMs.fps > 0, `${profile.id}: ${r.frameMs.fps} fps (frame p50 ${r.frameMs.p50} ms, p95 ${r.frameMs.p95} ms)`);
    check(r.backgroundPause.clockAdvancedMs <= 250, `${profile.id}: the campaign clock holds in the background (advanced ${r.backgroundPause.clockAdvancedMs} ms in 3 s hidden)`);
    check(r.heap.growth <= 0.25, `${profile.id}: heap after 20 open/close cycles ${(r.heap.afterTwentyCyclesBytes / 1048576).toFixed(1)} MiB vs ${(r.heap.afterWarmupBytes / 1048576).toFixed(1)} MiB after 6 (${Math.round(r.heap.growth * 100)} % growth; samples ${r.heap.samplesBytes.map((b) => (b / 1048576).toFixed(1)).join(', ')} MiB)`);
    console.log(`     library launch ${r.libraryLaunchMs} ms`);
  }
} finally {
  writeFileSync(join(OUT, 'results.json'), `${JSON.stringify({ environment, results, unverified: ['physical phone or foldable', 'physical midrange Android', '30-minute battery and thermal session', 'real 120 Hz display'] }, null, 2)}\n`);
  await browser.close();
  await server.stop();
}
if (failures.length) {
  console.error(`Retro Adventure perf: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log(`Retro Adventure perf: all checks passed (results in ${join(OUT, 'results.json')})`);
