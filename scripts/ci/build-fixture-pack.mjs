#!/usr/bin/env node
// Writes the cleared, original fixture pack (games/retro-adventure/fixtures/pack-original, CC0)
// as the zip an owner uploads, for the Android emulator test of a server pack download (#165).
// Usage: node scripts/ci/build-fixture-pack.mjs <out-dir>   (needs packages/game-packs built)
// Only the fixture pack is ever written: no other game files reach a test APK.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = process.argv[2];
if (!out) {
  console.error('usage: build-fixture-pack.mjs <out-dir>');
  process.exit(2);
}
const packs = createRequire(import.meta.url)(join(ROOT, 'packages/game-packs/dist/node.js'));
const root = packs.folderRoot(join(ROOT, 'games/retro-adventure/fixtures/pack-original'), 'assets');
const source = packs.folderSource(root, 'assets');
const items = source.list().map((path) => ({ path: `game-files-main/${path}`, data: new Uint8Array(source.read(path)) }));
mkdirSync(join(out, 'packs'), { recursive: true });
const file = join(out, 'packs', 'fixture-pack.zip');
writeFileSync(file, Buffer.from(packs.writeZip(items, (d) => deflateRawSync(d))));
console.log(`fixture pack: ${items.length} files → ${file}`);
