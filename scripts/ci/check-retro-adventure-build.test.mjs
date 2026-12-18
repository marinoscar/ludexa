// node --test scripts/ci/check-retro-adventure-build.test.mjs
// #97: the Retro Adventure packaging gate is green on a complete build and red when a pack file, an
// engine chunk, the worker or a precache entry is missing, when a pack path's case differs, when the
// APK lacks or changes a file, and when the game outgrows its budget.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { crc32 } from 'node:zlib';

import { checkRetroAdventureBuild, precacheUrls } from './check-retro-adventure-build.mjs';

const sha256 = (text) => createHash('sha256').update(Buffer.from(text)).digest('hex');

/** A stored-only zip writer, enough for a fixture APK. */
function writeZip(files) {
  const parts = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const PACK_FILES = {
  'assets/gfx/kid.png': 'PNG-kid',
  'assets/maps/level1.json': '{"room":1}',
  'assets/sfx/step.wav': 'RIFF-step',
};

function pack() {
  const manifest = {
    format: 'ludexa-retro-pack/1',
    contentPackId: 'ludexa-practice',
    contentVersion: '1.0.0',
    kind: 'practice',
    files: Object.entries(PACK_FILES).map(([path, text]) => ({ path, bytes: Buffer.byteLength(text), sha256: sha256(text) })),
  };
  return { 'pack.json': JSON.stringify(manifest), ...PACK_FILES };
}

/** A web build shaped like Vite's: the kid sprite inlined as a data URL, the rest emitted. */
function dist(packFiles) {
  const files = {
    'index.html': '<!doctype html><div id="root"></div>',
    'assets/pack-AAA.json': packFiles['pack.json'],
    'assets/level1-BBB.json': packFiles['assets/maps/level1.json'],
    'assets/step-CCC.wav': packFiles['assets/sfx/step.wav'],
    'assets/GameView-DDD.js': `const pack="/assets/pack-AAA.json";const kid="data:image/png;base64,${Buffer.from(packFiles['assets/gfx/kid.png']).toString('base64')}";`,
    'assets/phaser.min-EEE.js': 'var Phaser={};',
    'assets/retro-legacy-princejs-FFF.js': 'export const PrinceJS={};',
    'assets/import.worker-GGG.js': 'onmessage=()=>{};',
    'build-info.json': '{}',
  };
  const urls = Object.keys(files).filter((p) => p !== 'build-info.json').map((p) => `/${p}`).sort();
  files['sw.js'] = `self.__LUDEXA_PRECACHE__=${JSON.stringify({ version: 'v1', urls })};\nself.addEventListener("install",()=>{});`;
  return files;
}

const scratch = mkdtempSync(join(tmpdir(), 'check-retro-build-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;

function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
}

/** Writes a case (pack, dist, optional APK), lets `edit` break it, and runs the gate. */
function run({ editPack, editDist, apk, budget } = {}) {
  const root = join(scratch, String((n += 1)));
  const packFiles = pack();
  const distFiles = dist(packFiles);
  editDist?.(distFiles);
  write(join(root, 'pack'), packFiles);
  write(join(root, 'dist'), distFiles);
  editPack?.(join(root, 'pack'));
  let apkPath;
  if (apk) {
    const entries = Object.fromEntries(Object.entries(distFiles).map(([rel, c]) => [`assets/web/${rel}`, c]));
    apk(entries);
    apkPath = join(root, 'app.apk');
    writeFileSync(apkPath, writeZip(entries));
  }
  return checkRetroAdventureBuild({ distDir: join(root, 'dist'), packDir: join(root, 'pack'), apk: apkPath, budget });
}

describe('check-retro-adventure-build', () => {
  it('passes a complete build and reports the pack, chunks and sizes', () => {
    const { problems, report } = run({ apk: () => {} });
    assert.deepEqual(problems, []);
    assert.equal(report.pack.files, 3);
    assert.equal(report.pack.emitted, 3); // pack.json, the map and the sound
    assert.equal(report.pack.inlined, 1); // the sprite
    assert.deepEqual(report.chunks['game view'].map((c) => c.path), ['assets/GameView-DDD.js']);
    assert.ok(report.apkBytes > 0);
  });

  it('fails when a pack file is missing from the web build', () => {
    const { problems } = run({ editDist: (d) => delete d['assets/step-CCC.wav'] });
    assert.ok(problems.includes('dist: assets/sfx/step.wav is not in the web build'), problems.join('\n'));
  });

  it('fails when a pack path differs in case on disk', () => {
    const { problems } = run({ editPack: (dir) => renameSync(join(dir, 'assets/gfx/kid.png'), join(dir, 'assets/gfx/Kid.png')) });
    assert.ok(problems.includes('pack: assets/gfx/kid.png is assets/gfx/Kid.png on disk (case differs)'), problems.join('\n'));
  });

  it('fails when the engine or the import worker is not emitted', () => {
    const { problems } = run({
      editDist: (d) => {
        delete d['assets/phaser.min-EEE.js'];
        delete d['assets/import.worker-GGG.js'];
      },
    });
    assert.ok(problems.some((p) => p.startsWith('dist: no engine (Phaser 2.6.2) chunk')), problems.join('\n'));
    assert.ok(problems.some((p) => p.startsWith('dist: no pack import worker chunk')), problems.join('\n'));
  });

  it('fails when a needed file is not precached', () => {
    const { problems } = run({ editDist: (d) => (d['sw.js'] = d['sw.js'].replace('"/assets/retro-legacy-princejs-FFF.js",', '')) });
    assert.deepEqual(problems, ['sw.js: /assets/retro-legacy-princejs-FFF.js is not precached']);
  });

  it('fails when the APK lacks a file or carries different bytes', () => {
    const { problems } = run({
      apk: (entries) => {
        delete entries['assets/web/assets/import.worker-GGG.js'];
        entries['assets/web/assets/GameView-DDD.js'] = 'changed';
      },
    });
    assert.ok(problems.includes('apk: assets/web/assets/import.worker-GGG.js is missing'), problems.join('\n'));
    assert.ok(problems.includes('apk: assets/web/assets/GameView-DDD.js differs from the web build'), problems.join('\n'));
  });

  it('fails when the game outgrows its budget', () => {
    const { problems } = run({ budget: 10 });
    assert.ok(problems.some((p) => p.startsWith('size: the game')), problems.join('\n'));
  });

  it('reads the precache list of a built worker', () => {
    assert.deepEqual(precacheUrls('self.__LUDEXA_PRECACHE__={"version":"x","urls":["/a.js"]};\nmore()'), ['/a.js']);
    assert.equal(precacheUrls('self.addEventListener()'), null);
  });
});
