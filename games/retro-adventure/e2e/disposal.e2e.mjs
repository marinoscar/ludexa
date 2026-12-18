#!/usr/bin/env node
// INT-02 (#80): the legacy runtime mounts and is destroyed 20 times in one page,
// in a real headful Chromium (never headless: AGENTS.md), under the Android
// app's Content-Security-Policy, with no request leaving the page's origin.
//
//   xvfb-run -a node games/retro-adventure/e2e/disposal.e2e.mjs
//
// Needs Playwright with Chromium on the require path (NODE_PATH), like apps/web/e2e.
// After every cycle: no canvas left, no timer pending, and once all cycles end
// no animation frame keeps firing, no audio context stays open and, after a
// forced collection, no Phaser.Game is retained (#83).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadChromium, serveHarness } from './lib/serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CYCLES = Number(process.env.CYCLES ?? 20);
const chromium = loadChromium();
const server = await serveHarness(join(HERE, 'harness.ts'));
const { origin } = server;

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
    // #83: after a forced collection no Phaser.Game is retained by anything (PIXI.game, the canvas pool).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    const proto = await cdp.send('Runtime.evaluate', { expression: 'window.Phaser.Game.prototype' });
    const found = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId });
    const retained = (await cdp.send('Runtime.callFunctionOn', { objectId: found.objects.objectId, functionDeclaration: 'function () { return this.length; }', returnByValue: true })).result.value;
    check(retained === 0, `${renderer}: no Phaser.Game retained after ${CYCLES} destroys and a collection (${retained})`);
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
