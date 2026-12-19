#!/usr/bin/env node
// Writes the cleared, original fixture pack (games/retro-adventure/fixtures/pack-original, CC0)
// as the server serves it to a device, for the Android emulator test of a server pack download
// (#165): the owner's upload (the game files in one folder) built and checked exactly as the
// `game-packs.build` job does (apps/api/src/game-packs/game-packs-build.job.ts).
// Usage: node scripts/ci/build-fixture-pack.mjs <out-dir>   (needs packages/game-packs built)
// Only cleared or freely shareable game files are ever written (the fixture pack, the DOS probe,
// Freedoom, Lure of the Temptress): no other game files reach a test APK.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

// The DOS games pack the Android DOS test plays (#172): the probe program only, written for
// Ludexa (games/dos-games/test/fixtures/probe, CC0), built and checked as the server does.
const probe = new Uint8Array(readFileSync(join(ROOT, 'games/dos-games/test/fixtures/probe/PROBE.COM')));
const dosType = packs.findPackType('dos-games');
const dosUpload = packs.writeZip([{ path: 'dos-files/Probe/PROBE.COM', data: probe }], (d) => deflateRawSync(d));
const dosPack = packs.buildPackNode(await packs.sourceFromZip(dosUpload, dosType), dosType);
await packs.validateDosPack(dosPack.zip, async (b) => createHash('sha256').update(b).digest('hex'));
const dosFile = join(out, 'packs', 'dos-probe-pack.zip');
writeFileSync(dosFile, Buffer.from(dosPack.zip));
console.log(`DOS probe pack: ${dosPack.manifest.files.length} files, ${dosPack.zip.byteLength} bytes → ${dosFile}`);

// Classic Shooter (#170): a pack with Freedoom: Phase 1 (BSD-style licence, free to
// share; games/doom/THIRD_PARTY.md). The workflow downloads Freedoom's release and checks
// its sha256 first, and names the game file in FREEDOOM_WAD; without it there is no pack,
// and DoomPackTest fails for want of its asset.
if (process.env.FREEDOOM_WAD) {
  const wad = new Uint8Array(readFileSync(process.env.FREEDOOM_WAD));
  const doomType = packs.findPackType('doom');
  const doomUpload = packs.writeZip([{ path: 'freedoom-0.13.0/freedoom1.wad', data: wad }], (d) => deflateRawSync(d));
  const doomPack = packs.buildPackNode(await packs.sourceFromZip(doomUpload, doomType), doomType, { title: 'Freedoom' });
  await packs.validateDoomPack(doomPack.zip, async (b) => createHash('sha256').update(b).digest('hex'));
  const doomFile = join(out, 'packs', 'freedoom-pack.zip');
  writeFileSync(doomFile, Buffer.from(doomPack.zip));
  console.log(`Freedoom pack: ${doomPack.manifest.files.length} files, ${doomPack.zip.byteLength} bytes → ${doomFile}`);
}

// Classic Adventures (#171): a pack with Lure of the Temptress (freeware, free to share with
// its licence intact; games/scummvm/THIRD_PARTY.md). The workflow downloads ScummVM's copy and
// checks its sha256 first, and names the .zip in LURE_ZIP; the owner's upload is that .zip as is.
if (process.env.LURE_ZIP) {
  const lureUpload = new Uint8Array(readFileSync(process.env.LURE_ZIP));
  const svmType = packs.findPackType('scummvm');
  const svmPack = packs.buildPackNode(await packs.sourceFromZip(lureUpload, svmType), svmType, { title: 'Classic Adventures' });
  await packs.validateScummvmPack(svmPack.zip, async (b) => createHash('sha256').update(b).digest('hex'));
  const svmFile = join(out, 'packs', 'lure-pack.zip');
  writeFileSync(svmFile, Buffer.from(svmPack.zip));
  console.log(`Lure pack: ${svmPack.manifest.files.length} files, ${svmPack.zip.byteLength} bytes → ${svmFile}`);
}
