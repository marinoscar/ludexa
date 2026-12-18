#!/usr/bin/env node
// Importing your own game files (#96, OFF-04), end to end, in a real headful Chromium (never
// headless: AGENTS.md), against the Vite dev server, with the browser OFFLINE for the import:
//
//   npm run e2e:retro-adventure-import --workspace=web   # = xvfb-run -a node e2e/retro-adventure-import.e2e.mjs
//
// The archives are built here, in memory, from the cleared fixture pack relabelled as a personal
// pack, plus hostile ones; no restricted file is read, written or uploaded anywhere.
// What it proves:
//  1. The card says "Game files not imported" and offers the import, which opens the settings sheet.
//  2. Offline, a valid archive imports (checked in a worker), and the status says Ready offline.
//  3. Hostile archives are refused in plain words (traversal, bomb, script, wrong hash), and the
//     imported files stay ready.
//  4. After a reload the files are still there, the card says Ready offline, and a new Classic
//     campaign plays the imported pack.
//  5. Remove asks first, then the files are gone and the card offers the import again.
//  6. No request leaves the dev server (the import makes none).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { isBackupSync, signInDevice } from './signed-in.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACK = resolve(WEB, '..', '..', 'games', 'retro-adventure', 'fixtures', 'pack-original');
const PORT = Number(process.env.PORT ?? 5321);
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(WEB, 'e2e', 'results', 'retro-adventure-import'));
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
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  return ok;
};

// --- archives -------------------------------------------------------------------------
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function zip(items) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of items) {
    const n = Buffer.from(name);
    const body = deflateRawSync(data);
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(0x031e, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    c.writeUInt32LE(offset, 42);
    parts.push(h, n, body);
    central.push(c, n);
    offset += h.length + n.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const practice = JSON.parse(readFileSync(join(PACK, 'pack.json'), 'utf8'));
const manifest = { ...practice, contentPackId: 'fixture-personal', contentVersion: '1.0.0', title: 'Fixture personal pack', kind: 'personal' };
const files = practice.files.map((f) => ({ name: f.path, data: readFileSync(join(PACK, f.path)) }));
const packJson = (m) => ({ name: 'pack.json', data: Buffer.from(JSON.stringify(m)) });
const archives = {
  valid: zip([packJson(manifest), ...files]),
  traversal: zip([packJson(manifest), ...files, { name: '../outside.png', data: files[0].data }]),
  bomb: zip([{ name: 'pack.json', data: Buffer.alloc(8 * 1024 * 1024) }]),
  script: zip([packJson(manifest), ...files, { name: 'index.html', data: Buffer.from('<script>alert(1)</script>') }]),
  wrongHash: zip([packJson({ ...manifest, files: manifest.files.map((f) => (f.path === 'assets/gfx/kid.png' ? { ...f, sha256: createHash('sha256').update('other').digest('hex') } : f)) }), ...files]),
};

// --- browser ---------------------------------------------------------------------------
async function startServer() {
  if (process.env.BASE_URL) return { base: process.env.BASE_URL, stop: () => undefined };
  const child = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const base = `http://localhost:${PORT}`;
  for (let i = 0; i < 150; i += 1) {
    try {
      if ((await fetch(base)).ok) return { base, stop: () => process.kill(-child.pid, 'SIGTERM') };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  process.kill(-child.pid, 'SIGTERM');
  throw new Error(`the Vite dev server did not start on ${base}`);
}

const server = await startServer();
const browser = await chromium.launch({ headless: false });
const origin = new URL(server.base).origin;
const offsite = [];
const errors = [];

try {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1280, height: 900 } });
  await signInDevice(ctx, server.base);
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith('/api')) {
      offsite.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e.stack ?? e)));
  const workers = [];
  p.on('worker', (w) => workers.push(w.url()));

  // 1. The card.
  await p.goto(server.base);
  const card = p.getByRole('article', { name: 'Retro Adventure' });
  await card.getByText('Practice levels included · Game files not imported').waitFor({ timeout: 30000 });
  check(true, 'the card says the game files are not imported');
  await card.getByRole('link', { name: 'Import your game files' }).click();
  const sheet = p.getByRole('dialog', { name: 'Retro Adventure settings' });
  await sheet.waitFor({ timeout: 20000 });
  const status = sheet.locator('[data-game-files-status]');
  await p.waitForFunction(() => document.querySelector('[data-game-files-status]')?.textContent === 'Not imported', null, { timeout: 10000 });
  check(true, 'the card’s action opens the settings sheet, which says Not imported');

  // 2. A hostile archive first, online, proves the checks run in a worker; then the import, offline.
  const input = sheet.locator('[data-game-files-input]');
  await input.setInputFiles({ name: 'first.zip', mimeType: 'application/zip', buffer: archives.script });
  await sheet.locator('[data-game-files-message="error"]').waitFor({ timeout: 30000 });
  check(workers.some((u) => u.includes('import.worker')), `the files are checked in a worker (${workers.join(', ') || 'none'})`);
  check(/script or a web page/.test((await sheet.locator('[data-game-files-message="error"]').textContent()) ?? ''), 'a script in an archive is refused before any import');
  check((await status.textContent()) === 'Not imported', 'and nothing is imported');
  await ctx.setOffline(true);
  await input.setInputFiles({ name: 'my-pack.zip', mimeType: 'application/zip', buffer: archives.valid });
  const ready = await p
    .waitForFunction(() => /^Ready offline: Fixture personal pack/.test(document.querySelector('[data-game-files-status]')?.textContent ?? ''), null, { timeout: 60000 })
    .then(() => true, () => false);
  check(ready, `offline, a valid archive imports and the status says Ready offline (${await status.textContent()})`);
  await p.screenshot({ path: join(SHOTS, 'imported.png') });

  // 3. Hostile archives.
  const expected = { traversal: /path that could write outside/, bomb: /expands far more/, script: /script or a web page/, wrongHash: /wrong checksum/ };
  for (const [name, pattern] of Object.entries(expected)) {
    await input.setInputFiles({ name: `${name}.zip`, mimeType: 'application/zip', buffer: archives[name] });
    const alert = sheet.locator('[data-game-files-message="error"]');
    const text = await alert.waitFor({ timeout: 30000 }).then(() => alert.textContent(), () => '');
    check(pattern.test(text ?? ''), `${name}: refused in plain words (${text})`);
    await p.waitForFunction(() => /^Ready offline/.test(document.querySelector('[data-game-files-status]')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => undefined);
    check(/^Ready offline/.test((await status.textContent()) ?? ''), `${name}: the imported files stay ready`);
  }
  await p.screenshot({ path: join(SHOTS, 'refused.png') });
  await sheet.getByRole('button', { name: 'Close' }).click();

  // 4. A reload (still offline: the dev server is local), the card, and a campaign on the imported pack.
  await ctx.setOffline(false);
  await p.goto(server.base);
  await card.getByText('Fixture personal pack · Ready offline on this device').waitFor({ timeout: 30000 }).then(
    () => check(true, 'after a reload the card says Ready offline'),
    () => check(false, 'after a reload the card says Ready offline'),
  );
  check((await card.getByRole('link', { name: 'Import your game files' }).count()) === 0, 'and no longer offers the import');
  await p.goto(`${server.base}/play/retro-adventure?mode=classic`);
  await p.locator('[data-adventure-stage] canvas').waitFor({ timeout: 60000 });
  await p.waitForFunction(() => document.querySelector('[data-adventure-stage]')?.getAttribute('data-pack') !== null, null, { timeout: 30000 });
  check((await p.locator('[data-adventure-stage]').getAttribute('data-pack')) === 'fixture-personal', 'a new Classic campaign plays the imported pack');
  await p.waitForFunction(() => (document.querySelector('[data-adventure-stage]')?.getAttribute('data-hero') || '') !== '', null, { timeout: 30000 });
  check(true, 'and the hero is in the level');

  // 5. Remove.
  await p.goto(`${server.base}/games/retro-adventure?settings=open`);
  await sheet.waitFor({ timeout: 20000 });
  await p.waitForFunction(() => /^Ready offline/.test(document.querySelector('[data-game-files-status]')?.textContent ?? ''), null, { timeout: 10000 });
  await sheet.getByRole('button', { name: 'Remove game files' }).click();
  check((await sheet.locator('[data-game-files-remove]').count()) === 1, 'Remove asks first');
  await sheet.locator('[data-game-files-remove]').getByRole('button', { name: 'Remove', exact: true }).click();
  await p.waitForFunction(() => document.querySelector('[data-game-files-status]')?.textContent === 'Not imported', null, { timeout: 10000 }).then(
    () => check(true, 'then the files are gone'),
    () => check(false, 'then the files are gone'),
  );
  await sheet.getByRole('button', { name: 'Close' }).click();
  await p.goto(server.base);
  await card.getByRole('link', { name: 'Import your game files' }).waitFor({ timeout: 20000 }).then(
    () => check(true, 'and the card offers the import again'),
    () => check(false, 'and the card offers the import again'),
  );
  await ctx.close();

  check(errors.length === 0, `no page error (${errors.join(' | ') || 'none'})`);
  const leaked = offsite.filter((url) => !isBackupSync(url));
  check(leaked.length === 0, `no request left the dev server, besides the app's backup sync (${leaked.join(', ') || 'none'})`);
} finally {
  await browser.close();
  server.stop();
}

if (failures.length > 0) {
  console.error(`\nRetro Adventure import e2e: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nRetro Adventure import e2e: all checks passed.');
