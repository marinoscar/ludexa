// E05.3 (#171): the ScummVM pack. Fixtures are invented bytes under the games' file
// names, never a real game's files.
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import {
  buildPack,
  CollectionPackError,
  findPackType,
  findScummvmGames,
  isSafeScummvmPath,
  PackBuildError,
  parseScummvmPackManifest,
  readCollectionFolder,
  SCUMMVM_ARCHIVE_LIMITS,
  scummvmPackType,
  sourceFromZip,
  validateScummvmPack,
  writeZip,
  type PackSource,
} from '../src/building.js';
import { nodePackTools } from '../src/node.js';

const sha = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const bytes = (s: string) => new TextEncoder().encode(s);
const memory = (files: Record<string, Uint8Array>): PackSource => ({ list: () => Object.keys(files).sort(), read: (p) => files[p]! });
const zipOf = (files: Record<string, Uint8Array>) => writeZip(Object.entries(files).map(([path, data]) => ({ path, data })), (d) => deflateRawSync(d));

const refusal = (run: () => unknown): PackBuildError => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PackBuildError);
    return error as PackBuildError;
  }
  throw new Error('expected a refusal');
};

/** An invented Lure-like folder and an invented Steel-Sky-like folder. */
const twoGames = () => ({
  'lure/Disk1.vga': bytes('vga one'),
  'lure/Disk2.vga': bytes('vga two'),
  'lure/Lure.exe': bytes('program data'),
  'lure/Manual.pdf': bytes('%PDF manual'),
  'lure/LICENSE.txt': bytes('terms'),
  'sky/sky.dnr': bytes('dnr'),
  'sky/sky.dsk': bytes('dsk'),
});

describe('finding the games in a ScummVM pack', () => {
  it('finds each known game by its landmark files, in its own folder', () => {
    expect(findScummvmGames(Object.keys(twoGames()))).toEqual([
      { id: 'lure', title: 'Lure of the Temptress', dir: 'lure' },
      { id: 'sky', title: 'Beneath a Steel Sky', dir: 'sky' },
    ]);
    expect(findScummvmGames(['QUEEN.1C', 'readme.txt'])).toEqual([{ id: 'queen', title: 'Flight of the Amazon Queen', dir: '' }]);
    expect(findScummvmGames(['drascula/packet.001'])).toEqual([{ id: 'drascula', title: 'Drascula: The Vampire Strikes Back', dir: 'drascula' }]);
    // Both landmark files of a set must be in one folder.
    expect(findScummvmGames(['a/sky.dnr', 'b/sky.dsk'])).toEqual([]);
    expect(findScummvmGames(['monkey/monkey.000'])).toEqual([]);
  });

  it('accepts plain paths and refuses traversal, depth, hidden parts and documents', () => {
    expect(isSafeScummvmPath('lure/Disk1.vga')).toBe(true);
    expect(isSafeScummvmPath('Beneath a Steel Sky (floppy)/sky.dnr')).toBe(true);
    for (const path of ['../sky.dnr', 'a/b/c/d/e/f/sky.dnr', '.hidden/sky.dnr', 'x/ sky.dnr', 'lure/Manual.pdf', '']) expect(isSafeScummvmPath(path)).toBe(false);
  });
});

describe('building a ScummVM pack', () => {
  it('is registered, keeps the games’ data, skips documents and passes its own device check', async () => {
    expect(findPackType('scummvm')).toBe(scummvmPackType);
    const built = buildPack(memory(twoGames()), scummvmPackType, nodePackTools, { title: 'Freeware adventures' });
    expect(built.manifest.format).toBe('ludexa-scummvm-pack/1');
    expect(built.manifest.title).toBe('Freeware adventures');
    expect(built.manifest.games).toEqual([
      { id: 'lure', title: 'Lure of the Temptress', dir: 'lure' },
      { id: 'sky', title: 'Beneath a Steel Sky', dir: 'sky' },
    ]);
    expect(built.manifest.files.map((f) => f.path)).toEqual(['lure/Disk1.vga', 'lure/Disk2.vga', 'lure/LICENSE.txt', 'lure/Lure.exe', 'sky/sky.dnr', 'sky/sky.dsk']);
    expect(built.skipped).toEqual(['lure/Manual.pdf']);
    await expect(scummvmPackType.validateBuilt!(built.zip)).resolves.toBeUndefined();
  });

  it('reads a game’s zip as published, with its top folder', async () => {
    const source = await sourceFromZip(zipOf({ 'lure/Disk1.vga': bytes('vga'), 'lure/README': bytes('read me') }), scummvmPackType);
    const built = buildPack(source, scummvmPackType, nodePackTools);
    expect(built.manifest.title).toBe('Classic Adventures');
    expect(built.manifest.games).toEqual([{ id: 'lure', title: 'Lure of the Temptress', dir: 'lure' }]);
  });

  it('refuses files with no game, files outside a game’s folder and two games in one folder', () => {
    expect(refusal(() => buildPack(memory({ 'notes.txt': bytes('hi') }), scummvmPackType, nodePackTools)).code).toBe('not_game_files');
    const outside = refusal(() => buildPack(memory({ 'lure/Disk1.vga': bytes('v'), 'stray.bin': bytes('x') }), scummvmPackType, nodePackTools));
    expect(outside.code).toBe('not_game_files');
    expect(outside.message).toContain('stray.bin');
    const shared = refusal(() => buildPack(memory({ 'games/Disk1.vga': bytes('v'), 'games/packet.001': bytes('p') }), scummvmPackType, nodePackTools));
    expect(shared.message).toContain('same folder');
    const inside = refusal(() => buildPack(memory({ 'Disk1.vga': bytes('v'), 'sky/sky.dnr': bytes('d'), 'sky/sky.dsk': bytes('k') }), scummvmPackType, nodePackTools));
    expect(inside.message).toContain('inside');
  });
});

describe('checking a ScummVM pack on the device', () => {
  const good = () => buildPack(memory(twoGames()), scummvmPackType, nodePackTools);

  it('accepts a good pack and reads one game’s files, relative to its folder', async () => {
    const { zip } = good();
    const manifest = await validateScummvmPack(zip, sha);
    expect(manifest.games.map((g) => g.id)).toEqual(['lure', 'sky']);
    const sky = await readCollectionFolder(zip, 'sky', SCUMMVM_ARCHIVE_LIMITS);
    expect(sky.map((f) => f.path).sort()).toEqual(['sky.dnr', 'sky.dsk']);
    expect(new TextDecoder().decode(sky.find((f) => f.path === 'sky.dnr')!.contents)).toBe('dnr');
  });

  it('refuses a changed file, an extra file, a missing manifest and a broken archive', async () => {
    const { manifest } = good();
    const json = bytes(JSON.stringify(manifest));
    const files = Object.fromEntries(Object.entries(twoGames()).filter(([p]) => !p.endsWith('.pdf')));
    const code = async (zip: Uint8Array) => (await validateScummvmPack(zip, sha).then(() => 'accepted', (e: unknown) => (e instanceof CollectionPackError ? e.code : String(e))));
    expect(await code(zipOf({ 'pack.json': json, ...files }))).toBe('accepted');
    expect(await code(zipOf({ 'pack.json': json, ...files, 'sky/sky.dnr': bytes('changed') }))).toBe('checksum');
    expect(await code(zipOf({ 'pack.json': json, ...files, 'sky/extra.bin': bytes('x') }))).toBe('extra_file');
    expect(await code(zipOf(files))).toBe('not_a_pack');
    expect(await code(bytes('not a zip at all'))).toBe('bad_zip');
  });

  it('refuses a manifest naming a game the pack does not hold, an unknown game or a document', () => {
    const { manifest } = good();
    expect(() => parseScummvmPackManifest({ ...manifest, games: [{ id: 'queen', title: 'Flight of the Amazon Queen', dir: 'queen' }] })).toThrow(CollectionPackError);
    expect(() => parseScummvmPackManifest({ ...manifest, games: [{ id: 'monkey', title: 'Other', dir: 'lure' }] })).toThrow(/monkey/);
    expect(() => parseScummvmPackManifest({ ...manifest, files: [...manifest.files, { path: 'lure/Manual.pdf', bytes: 1, sha256: 'a'.repeat(64) }] })).toThrow(/Manual\.pdf/);
    expect(() => parseScummvmPackManifest({ ...manifest, games: [(manifest.games as object[])[0], { ...(manifest.games as object[])[1]!, dir: 'lure' }] })).toThrow(CollectionPackError);
    expect(() => parseScummvmPackManifest({ ...manifest, format: 'other' })).toThrow(CollectionPackError);
  });
});
