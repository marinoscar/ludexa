// node --test scripts/ci/check-apk-assets.test.mjs
// OFF-08 (#11): the APK asset check is green on a complete package and red when a game
// asset is removed, a file differs, a remote resource is required or a font is missing.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';

import { checkApkAssets, localReferences, readZip } from './check-apk-assets.mjs';

/** A minimal zip writer (stored and deflated entries), enough for fixture APKs. */
function writeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const deflate = name.endsWith('.js');
    const data = deflate ? deflateRawSync(raw) : raw;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralDir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, end]);
}

const FONTS = ['bricolage-grotesque-latin-700', 'bricolage-grotesque-latin-800', 'dm-sans-latin-400', 'dm-sans-latin-700'];

/** A small web build shaped like Vite's output, with one lazily loaded game chunk. */
function webBuild() {
  const files = {
    'index.html':
      '<!doctype html><html><head><link rel="icon" href="/favicon.svg" /><link rel="manifest" href="/manifest.webmanifest" />' +
      '<script type="module" crossorigin src="/assets/index-AAA.js"></script>' +
      '<link rel="modulepreload" crossorigin href="/assets/vendor-BBB.js"><link rel="stylesheet" href="/assets/index-CCC.css"></head>' +
      '<body><div id="root"></div></body></html>',
    'assets/index-AAA.js':
      'import{t}from"./vendor-BBB.js";const d=(m.f||(m.f=["assets/game-tally-DDD.js","assets/vendor-BBB.js"]));' +
      'const load=()=>import("./game-tally-DDD.js");t(load);',
    'assets/vendor-BBB.js': 'export const t=(f)=>f;',
    'assets/game-tally-DDD.js': 'import{t}from"./vendor-BBB.js";export default function Tally(){return t("Take")}',
    'assets/index-CCC.css': FONTS.map((f) => `@font-face{src:url(/assets/${f}-normal-X.woff2) format("woff2")}`).join(''),
    'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    'manifest.webmanifest': '{"icons":[{"src":"/favicon.svg"}]}',
    'build-info.json': '{"schema":1,"games":["test-game"],"shell":"starter"}',
  };
  for (const f of FONTS) files[`assets/${f}-normal-X.woff2`] = 'wOF2';
  return files;
}

const scratch = mkdtempSync(join(tmpdir(), 'check-apk-assets-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;

/** Writes `dist` to disk and packages `apk` (default: the same files) as assets/web/. */
function fixture(dist, apk = dist) {
  const distDir = join(scratch, `dist-${(n += 1)}`);
  mkdirSync(distDir, { recursive: true });
  for (const [name, content] of Object.entries(dist)) {
    mkdirSync(dirname(join(distDir, name)), { recursive: true });
    writeFileSync(join(distDir, name), content);
  }
  const entries = { 'AndroidManifest.xml': 'manifest', 'classes.dex': 'dex' };
  for (const [name, content] of Object.entries(apk)) entries[`assets/web/${name}`] = content;
  return { apk: writeZip(entries), distDir };
}

describe('check-apk-assets (OFF-08)', () => {
  it('reads a zip with stored and deflated entries', () => {
    const zip = readZip(writeZip({ 'a.txt': 'plain', 'dir/b.js': 'export const b = 1;' }));
    assert.deepEqual([...zip.keys()], ['a.txt', 'dir/b.js']);
    assert.equal(zip.get('dir/b.js')().toString(), 'export const b = 1;');
  });

  it('resolves the local references Vite writes', () => {
    const refs = localReferences('assets/index-AAA.js', webBuild()['assets/index-AAA.js']);
    assert.deepEqual(refs.sort(), ['assets/game-tally-DDD.js', 'assets/vendor-BBB.js']);
    assert.deepEqual(localReferences('index.html', '<a href="https://example.test/x.js">'), []);
    // Retro Adventure's runtime names pack keys, never URLs (#81): not references.
    assert.deepEqual(localReferences('assets/retro-legacy-princejs-Ab1_c.js', '"assets/sfx/x.mp3","assets/gfx/y.png"'), []);
    assert.deepEqual(localReferences('assets/phaser.min-J2Hd.js', 'main:"./src/p2.js",a("../package.json")'), []);
    assert.deepEqual(localReferences('assets/other-Ab1.js', '"assets/sfx/x.mp3"'), ['assets/sfx/x.mp3']);
  });

  it('passes a complete package', () => {
    const result = checkApkAssets(fixture(webBuild()));
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.games, ['test-game']);
    assert.equal(result.packaged, Object.keys(webBuild()).length);
  });

  it('fails when a game chunk is removed from the build (red when a game asset is removed)', () => {
    const files = webBuild();
    delete files['assets/game-tally-DDD.js'];
    const { problems } = checkApkAssets(fixture(files));
    assert.ok(problems.some((p) => /index-AAA\.js references \/assets\/game-tally-DDD\.js, which is not in the APK/.test(p)), problems.join('\n'));
  });

  it('fails when a built file is not packaged, or packaged with other bytes', () => {
    const packaged = webBuild();
    delete packaged['favicon.svg'];
    packaged['assets/vendor-BBB.js'] = 'export const t=0;';
    const { problems } = checkApkAssets(fixture(webBuild(), packaged));
    assert.ok(problems.includes('missing from the APK: assets/web/favicon.svg'), problems.join('\n'));
    assert.ok(problems.includes('differs from the web build: assets/web/assets/vendor-BBB.js'), problems.join('\n'));
  });

  it('fails on a remote font, script or style', () => {
    const files = webBuild();
    files['assets/index-CCC.css'] += '@import url(https://fonts.example.test/css2?family=X);';
    files['index.html'] = files['index.html'].replace('</head>', '<script src="https://cdn.example.test/lib.js"></script></head>');
    const { problems } = checkApkAssets(fixture(files));
    assert.ok(problems.some((p) => p.includes('fonts.example.test')), problems.join('\n'));
    assert.ok(problems.some((p) => p.includes('cdn.example.test')), problems.join('\n'));
  });

  it('fails when a brand font is missing', () => {
    const files = webBuild();
    delete files['assets/dm-sans-latin-700-normal-X.woff2'];
    const { problems } = checkApkAssets(fixture(files));
    assert.ok(problems.some((p) => p.includes('dm-sans-latin-700')), problems.join('\n'));
  });

  it('fails without the build stamp or the web build', () => {
    const files = webBuild();
    delete files['build-info.json'];
    assert.ok(checkApkAssets(fixture(files)).problems.some((p) => p.includes('build-info.json')));
    assert.ok(checkApkAssets({ apk: writeZip({ 'classes.dex': 'x' }), distDir: fixture({}).distDir }).problems.some((p) => p.includes('no assets/web/')));
  });
});
