#!/usr/bin/env node
// #92: can a campaign resume from a room boundary or the exact moment, rather than the start
// of the level? A spike on the Practice pack, in a real headful Chromium (never headless:
// AGENTS.md), with input scripted by simulation tick so two runs see the same input.
//
//  A. Level-start determinism: the same level start and the same input, twice, give the same
//     world (hero, enemies, every tile, the level and the Game state) at every tick.
//  B. Room-safe prototype: a snapshot of every primitive field of the world on the tick the
//     hero enters room 2, copied into a fresh session of the same level, then the same input:
//     does the world go on as in run A?
//  C. Exact prototype: the same, mid-room.
// The script prints what it finds; it fails only if A is not deterministic (the level start
// is what the game ships) or if B or C would wrongly pass a check they should not.
//
//   xvfb-run -a node games/retro-adventure/e2e/resume-spike.e2e.mjs     (NODE_PATH holds Playwright)
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME, loadChromium, serveHarness } from './lib/serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(process.env.SHOTS_DIR ?? join(HERE, 'results'));
mkdirSync(OUT, { recursive: true });
const chromium = loadChromium();
const server = await serveHarness(join(HERE, 'resume-spike-harness.ts'), { packDir: join(GAME, 'fixtures/pack-original') });
const browser = await chromium.launch({ headless: false });

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

// Level 1: run right from tick 5 to tick 70 (through room 1, over the button, into room 2).
const LEVEL = 1;
const SCRIPT = [
  [5, 'right', true],
  [70, 'right', false],
];
const LAST = 140;

// Cosmetic: a torch's flame frame starts from Phaser's own random generator (seeded from the
// wall clock at boot) and changes nothing in play. Every other field counts.
const TILE_TORCH = 19;
const isTorchStep = (path, a, b) => /^tiles\.[0-9]+:[0-9]+\.step$/.test(path) && (a?.__element === TILE_TORCH || b?.__element === TILE_TORCH);

/** Paths where two worlds differ (at most `max`), torch flames aside. */
function diff(a, b, path = '', out = [], max = 12, parent) {
  if (out.length >= max) return out;
  if (parent && isTorchStep(path, parent.a, parent.b)) return out;
  if (a === b) return out;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    out.push(`${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
    return out;
  }
  const tagged = { a: { __element: a.element }, b: { __element: b.element } };
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], path ? `${path}.${k}` : k, out, max, tagged);
  return out;
}

async function page() {
  const p = await browser.newPage({ viewport: { width: 640, height: 400 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.route((url) => url.origin !== server.origin, (route) => route.abort('blockedbyclient'));
  await p.goto(`${server.origin}/`);
  await p.waitForSelector('body[data-ready="true"]', { state: 'attached' });
  return { p, errors };
}

async function run() {
  const { p, errors } = await page();
  await p.evaluate(([level, script, last]) => window.spike.start(level, { script, recordFrom: 0, recordTo: last }), [LEVEL, SCRIPT, LAST]);
  await p.waitForFunction((last) => window.spike.tick() > last, LAST, { timeout: 60000, polling: 100 });
  const trace = await p.evaluate(() => window.spike.trace);
  await p.evaluate(() => window.spike.destroy());
  await p.close();
  return { trace, errors };
}

/** A fresh session of the level, then a restore of `snap` taken at tick `at`, then the same input. */
async function restored(at, snap) {
  const { p, errors } = await page();
  await p.evaluate(([level, script, last]) => window.spike.start(level, { script: script.filter(([t]) => t >= 0), recordFrom: 0, recordTo: last }), [LEVEL, SCRIPT, LAST]);
  await p.waitForFunction(() => window.spike.world() !== null && window.spike.tick() >= 2, null, { timeout: 60000, polling: 50 });
  const result = await p.evaluate(([t, s]) => window.spike.restore(t, s), [at, snap]);
  const immediately = await p.evaluate(() => window.spike.world());
  // A restore that leaves the engine unable to step is a result, not a crash of the spike.
  let stalledAt = null;
  try {
    await p.waitForFunction((last) => window.spike.tick() > last, LAST, { timeout: 30000, polling: 100 });
  } catch {
    stalledAt = await p.evaluate(() => window.spike.tick());
  }
  const trace = await p.evaluate(() => window.spike.trace);
  await p.evaluate(() => window.spike.destroy());
  await p.close();
  return { result, immediately, trace, errors, stalledAt };
}

const report = { level: LEVEL, script: SCRIPT, ticks: LAST };
try {
  // A. Level-start determinism.
  const a = await run();
  const b = await run();
  const firstDiff = a.trace.findIndex((t, i) => diff(t.world, b.trace[i]?.world).length > 0);
  check(a.trace.length > 100 && a.trace.length === b.trace.length, `two runs recorded the same ticks (${a.trace.length}, ${b.trace.length})`);
  check(firstDiff === -1, `A: the same level start and input give the same world at every tick${firstDiff === -1 ? '' : ` (first difference at tick ${a.trace[firstDiff].tick}: ${diff(a.trace[firstDiff].world, b.trace[firstDiff].world).join('; ')})`}`);
  report.levelStartDeterministic = firstDiff === -1;
  const fields = a.trace[0].world;
  report.inventory = {
    kidFields: Object.keys(fields.kid ?? {}).length,
    enemyCount: fields.enemies.length,
    tiles: Object.keys(fields.tiles).length,
    tileFields: Object.values(fields.tiles).reduce((n, t) => n + Object.keys(t ?? {}).length, 0),
    levelFields: Object.keys(fields.level ?? {}).length,
    gameFields: Object.keys(fields.game ?? {}).length,
  };
  console.log(`     inventory of primitive world state: ${JSON.stringify(report.inventory)}`);

  // B and C: room boundary and mid-room.
  const roomTick = a.trace.find((t, i) => i > 0 && t.world?.kid?.room !== a.trace[i - 1].world?.kid?.room)?.tick;
  const midTick = 30;
  check(typeof roomTick === 'number', `the hero enters room 2 on tick ${roomTick}`);
  for (const [name, at] of [
    ['room-safe', roomTick],
    ['exact', midTick],
  ]) {
    const snap = a.trace.find((t) => t.tick === at).world;
    const r = await restored(at, snap);
    const atOnce = diff(snap, r.immediately);
    const later = r.trace.map((t) => ({ tick: t.tick, d: diff(a.trace.find((x) => x.tick === t.tick)?.world, t.world) }));
    const firstBad = later.find((t) => t.d.length > 0);
    const noTimers = (w) => (w ? { ...w, pendingTimers: 0 } : w);
    const laterState = r.trace.map((t) => ({ tick: t.tick, d: diff(noTimers(a.trace.find((x) => x.tick === t.tick)?.world), noTimers(t.world)) }));
    const firstStateBad = laterState.find((t) => t.d.length > 0);
    const matches = !firstBad && later.length > 20;
    report[name] = {
      tick: at,
      refusedFields: r.result.refused,
      differsRightAfterRestore: atOnce,
      continuedTicks: later.length,
      firstDivergence: firstBad ? { tick: firstBad.tick, ticksAfterRestore: firstBad.tick - at, fields: firstBad.d } : null,
      pageErrors: r.errors,
      stalledAtTick: r.stalledAt,
      stateDivergenceIgnoringTimers: firstStateBad ? { tick: firstStateBad.tick, ticksAfterRestore: firstStateBad.tick - at, fields: firstStateBad.d } : null,
    };
    console.log(`     ${name} (tick ${at}): ${matches ? 'the world goes on exactly as in run A' : `${r.stalledAt !== null ? `stalls at tick ${r.stalledAt}${r.errors.length ? ` (${r.errors[0].slice(0, 120)})` : ''}; ` : ''}diverges ${firstBad ? `${firstBad.tick - at} ticks after the restore: ${firstBad.d.slice(0, 6).join('; ')}` : 'immediately'}`}`);
    console.log(`       timers aside: ${firstStateBad ? `the world differs ${firstStateBad.tick - at} ticks after the restore: ${firstStateBad.d.slice(0, 6).join('; ')}` : `the world matches run A for ${laterState.length} ticks`}`);
    report[name].reproduces = matches;
  }
  writeFileSync(join(OUT, 'resume-spike.json'), JSON.stringify(report, null, 2));
  console.log(`     report: ${join(OUT, 'resume-spike.json')}`);
  check(a.errors.length === 0 && b.errors.length === 0, `no page error (${[...a.errors, ...b.errors].slice(0, 2).join(' | ') || 'none'})`);
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\nResume spike: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nResume spike: done.');
