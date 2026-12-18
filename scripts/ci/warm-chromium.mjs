#!/usr/bin/env node
// Warms up headful Chromium on a fresh CI runner before the browser suites run (#148).
//
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/ci/warm-chromium.mjs   (NODE_PATH holds Playwright)
//
// Chromium's first launch on a new runner (font cache, GPU process, first compositor frame) can
// leave the first page unable to produce a frame: `page.screenshot` then fails with "Protocol
// error (Page.captureScreenshot): Unable to capture screenshot". Every such failure seen in CI was
// the first screenshot of the first suite in a job; later launches never failed. This launches the
// browser once, as the suites do (headful: AGENTS.md), and takes a screenshot until one works, so
// the suites start on a warmed-up runner. It changes no suite and retries nothing inside one.
// Exit code: 0 once a screenshot works; 1 when every attempt failed.
import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const ATTEMPTS = 10;
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const started = Date.now();
const browser = await chromium.launch({ headless: false });
let ok = 0;
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  await page.setContent(
    '<!doctype html><html><body style="font: 16px system-ui, sans-serif; background: #F3F7F5">' +
      '<h1>Warm-up</h1><p>Chromium draws its first frame here, not in a suite.</p></body></html>',
  );
  for (let attempt = 1; attempt <= ATTEMPTS && !ok; attempt += 1) {
    try {
      // Two animation frames: the page has been laid out and painted at least once.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.screenshot();
      ok = attempt;
    } catch (error) {
      errors.push(`attempt ${attempt}: ${String(error.message ?? error).split('\n')[0]}`);
      await page.waitForTimeout(1000);
    }
  }
} finally {
  await browser.close();
}

const ms = Date.now() - started;
const line = ok
  ? `Chromium warm-up: a screenshot worked on attempt ${ok} of ${ATTEMPTS} (${ms} ms)`
  : `Chromium warm-up: no screenshot in ${ATTEMPTS} attempts (${ms} ms)`;
console.log(line);
for (const e of errors) console.log(`  ${e}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n${errors.map((e) => `- ${e}`).join('\n')}\n`);
}
process.exit(ok ? 0 : 1);
