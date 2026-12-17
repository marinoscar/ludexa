#!/usr/bin/env node
// INT-02 (#80): the legacy runtime mounts and is destroyed 20 times in one page,
// in a real headful Chromium (never headless: AGENTS.md), under the Android
// app's Content-Security-Policy, with no request leaving the page's origin.
//
//   xvfb-run -a node games/retro-adventure/e2e/disposal.e2e.mjs
//
// Needs Playwright with Chromium on the require path (NODE_PATH), like apps/web/e2e.
// After every cycle: no canvas left, no timer pending, and once all cycles end
// no animation frame keeps firing and no audio context stays open.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME = resolve(HERE, '..');
const require = createRequire(import.meta.url);
const CYCLES = Number(process.env.CYCLES ?? 20);

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
  process.exit(2);
}
const esbuild = require('esbuild');

// The Android app's policy (apps/android, WebViewAssetLoader), minus nothing.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

const phaserPath = require.resolve('phaser/build/phaser.min.js');
const runtimePath = join(GAME, 'vendor/princejs/generated/retro-legacy-princejs.js');
const bundle = await esbuild.build({
  entryPoints: [join(HERE, 'harness.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  target: 'es2022',
  plugins: [
    {
      name: 'url-imports',
      setup(build) {
        build.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'url' }));
        build.onLoad({ filter: /.*/, namespace: 'url' }, (args) => ({
          contents: `export default ${JSON.stringify(args.path.includes('phaser') ? '/phaser.min.js' : '/retro-legacy-princejs.js')};`,
          loader: 'js',
        }));
      },
    },
  ],
});

const files = {
  '/': ['text/html', '<!doctype html><meta charset="utf-8"><title>disposal</title><div id="game"></div><script type="module" src="/harness.js"></script>'],
  '/harness.js': ['text/javascript', bundle.outputFiles[0].text],
  '/phaser.min.js': ['text/javascript', readFileSync(phaserPath)],
  '/retro-legacy-princejs.js': ['text/javascript', readFileSync(runtimePath)],
};
const server = createServer((req, res) => {
  const file = files[req.url ?? '/'];
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': file[0], 'content-security-policy': CSP, 'cache-control': 'no-store' });
  res.end(file[1]);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

const browser = await chromium.launch({ headless: false });
try {
  for (const renderer of ['auto', 'canvas']) {
    const page = await browser.newPage();
    const foreign = [];
    const errors = [];
    const csp = [];
    page.on('request', (r) => {
      if (!r.url().startsWith(origin) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) foreign.push(r.url());
    });
    page.on('pageerror', (e) => errors.push(process.env.STACKS ? String(e.stack) : String(e)));
    page.on('console', (m) => {
      if (/Content.Security.Policy/i.test(m.text())) csp.push(m.text());
    });
    await page.goto(`${origin}/`);
    await page.waitForSelector('body[data-ready="true"]', { state: 'attached' });
    let booted = 0;
    let leaks = 0;
    for (let i = 0; i < CYCLES; i++) {
      const r = await page.evaluate((mode) => window.harness.cycle(mode, 300), renderer);
      if (r.booted) booted++;
      const canvases = await page.evaluate(() => window.harness.canvases());
      if (canvases !== 0 || r.pendingTimers !== 0) leaks++;
    }
    // One short cycle that is destroyed before Phaser boots.
    await page.evaluate((mode) => window.harness.cycle(mode, 0), renderer);
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({
      raf: window.harness.state.rafActive,
      canvases: window.harness.canvases(),
      audio: window.harness.audioContexts(),
      audioCreated: window.harness.audioContextsCreated(),
      missing: window.harness.state.events.filter((e) => e.type === 'assetMissing').length,
    }));
    // Still none a moment later: no loop re-arms itself.
    await page.waitForTimeout(300);
    const rafLater = await page.evaluate(() => window.harness.state.rafActive);
    check(booted === CYCLES, `${renderer}: Phaser booted in ${booted}/${CYCLES} sessions`);
    check(leaks === 0, `${renderer}: no canvas or timer left after any of ${CYCLES} destroys (${leaks} leaks)`);
    check(after.canvases === 0, `${renderer}: no canvas in the page at the end`);
    check(after.raf === 0 && rafLater === 0, `${renderer}: no animation frame pending after the last destroy (${after.raf}, ${rafLater})`);
    check(after.audio === 0, `${renderer}: no audio context left open (${after.audio} of ${after.audioCreated} created)`);
    check(after.missing > 0, `${renderer}: assets the pack lacks are reported, not fetched (${after.missing} reports)`);
    check(foreign.length === 0, `${renderer}: no request left the origin (${foreign.join(', ') || 'none'})`);
    check(csp.length === 0, `${renderer}: no CSP violation (${csp.join(' | ') || 'none'})`);
    check(errors.length === 0, `${renderer}: no page error (${errors.slice(0, 3).join(' | ') || 'none'})`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nINT-02 disposal: all checks passed.');
