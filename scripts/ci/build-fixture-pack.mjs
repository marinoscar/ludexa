#!/usr/bin/env node
// Writes the cleared, original fixture pack (games/retro-adventure/fixtures/pack-original, CC0)
// as the server serves it to a device, for the Android emulator test of a server pack download
// (#165): the owner's upload (the game files in one folder) built and checked exactly as the
// `game-packs.build` job does (apps/api/src/game-packs/game-packs-build.job.ts).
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
const upload = packs.writeZip(items, (d) => deflateRawSync(d));
// What the server does with that upload: build the pack, then check it as a device will.
const type = packs.findPackType('retro-adventure');
const pack = packs.buildPackNode(await packs.sourceFromZip(upload, type), type, { title: 'Prince of Persia' });
await packs.validatePackArchive(pack.zip);
mkdirSync(join(out, 'packs'), { recursive: true });
const file = join(out, 'packs', 'fixture-pack.zip');
writeFileSync(file, Buffer.from(pack.zip));
console.log(`fixture pack: ${pack.manifest.files.length} files, ${pack.zip.byteLength} bytes → ${file}`);
