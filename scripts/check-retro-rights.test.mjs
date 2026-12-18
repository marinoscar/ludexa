/**
 * Tests for the Retro Adventure rights gate (#77). Planted files are invented
 * bytes; the test builds its own denylist from them, so no restricted content
 * is ever needed to prove the gate fails.
 *
 *   node --test scripts/check-retro-rights.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { findProblems, generateDenylist, GAME_DIR, isEngineBundle, REQUIRED_NOTICES, sha256 } from './check-retro-rights.mjs';

const NOTICES = REQUIRED_NOTICES.join('\n');

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'retro-rights-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const run = (root, files, denylist, extra = {}) =>
  findProblems({ root, files: files.map((f) => join(root, f)), denylist, vendorManifest: null, thirdParty: NOTICES, ...extra });

test('a clean tree passes', () => {
  const root = tree({ 'games/retro-adventure/src/a.ts': 'export const a = 1;\n' });
  const denylist = { assets: [{ path: 'assets/gfx/x.png', sha256: sha256('restricted-placeholder') }] };
  assert.deepEqual(run(root, ['games/retro-adventure/src/a.ts'], denylist), []);
});

test('a byte-identical restricted file anywhere fails', () => {
  const root = tree({ 'apps/web/public/x.png': 'restricted-placeholder' });
  const denylist = { assets: [{ path: 'assets/gfx/x.png', sha256: sha256('restricted-placeholder') }] };
  const problems = run(root, ['apps/web/public/x.png'], denylist);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /identical to restricted upstream asset assets\/gfx\/x\.png/);
});

test('a re-indented restricted JSON file fails by value', () => {
  const upstream = tree({ 'assets/maps/level1.json': '{"number":1,"room":[1,2]}' });
  const denylist = generateDenylist(join(upstream, 'assets'));
  const root = tree({ 'games/retro-adventure/fixtures/l.json': '{\n  "number": 1,\n  "room": [1, 2]\n}\n' });
  const problems = run(root, ['games/retro-adventure/fixtures/l.json'], denylist);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /same JSON value as restricted upstream asset assets\/maps\/level1\.json/);
});

test('a restricted media type under the game fails', () => {
  const root = tree({ [`${GAME_DIR}/fixtures/song.mp3`]: 'invented' });
  const problems = run(root, [`${GAME_DIR}/fixtures/song.mp3`], { assets: [] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /restricted media type/);
});

test('missing notices fail', () => {
  const root = tree({});
  const problems = run(root, [], { assets: [] }, { thirdParty: 'nothing here' });
  assert.equal(problems.length, REQUIRED_NOTICES.length);
  const absent = run(root, [], { assets: [] }, { thirdParty: null });
  assert.match(absent[0], /THIRD_PARTY\.md is missing/);
});

test('a vendored file missing from, or changed against, the manifest fails', () => {
  const root = tree({
    [`${GAME_DIR}/vendor/princejs/upstream/src/Kid.js`]: 'changed',
    [`${GAME_DIR}/vendor/princejs/upstream/src/Extra.js`]: 'extra',
  });
  const vendorManifest = { files: [{ path: 'src/Kid.js', sha256: sha256('original') }, { path: 'src/Gone.js', sha256: sha256('gone') }] };
  const problems = run(root, [], { assets: [] }, { vendorManifest });
  assert.equal(problems.length, 3);
  assert.ok(problems.some((p) => /Kid\.js: does not match/.test(p)));
  assert.ok(problems.some((p) => /Extra\.js: not listed/.test(p)));
  assert.ok(problems.some((p) => /Gone\.js: listed in vendor-manifest\.json but missing/.test(p)));
});

test('an engine bundle without its license headers fails', () => {
  const root = tree({ 'dist/assets/retro-legacy-abc.js': 'minified without headers', 'dist/assets/phaser.min-abc.js': 'no header' });
  const problems = run(root, [], { assets: [] }, { bundles: [join(root, 'dist/assets/retro-legacy-abc.js'), join(root, 'dist/assets/phaser.min-abc.js')] });
  assert.equal(problems.length, 4);
  assert.ok(problems.some((p) => /retro-legacy-abc\.js: .*"The Unlicense"/.test(p)));
  assert.ok(problems.some((p) => /phaser\.min-abc\.js: .*"Photon Storm Ltd\."/.test(p)));
});

test('engine bundles that keep their headers pass', () => {
  const root = tree({
    'dist/assets/retro-legacy-princejs-abc.js': '/*! PrinceJS ... released under The Unlicense */',
    'dist/assets/phaser.min-abc.js': '/* Phaser v2.6.2 - http://phaser.io - @photonstorm - (c) 2016 Photon Storm Ltd. */',
  });
  const bundles = ['dist/assets/retro-legacy-princejs-abc.js', 'dist/assets/phaser.min-abc.js'].map((p) => join(root, p));
  assert.deepEqual(run(root, [], { assets: [] }, { bundles }), []);
  assert.equal(isEngineBundle('dist/assets/index-abc.js'), false);
});
