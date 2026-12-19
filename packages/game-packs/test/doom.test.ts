// E05.2 (#170): the DOOM-engine pack. Fixtures are invented bytes under the game
// files' names (four header bytes and filler), never a real game's files.
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { buildPack, CollectionPackError, doomPackType, findDoomGames, findPackType, isSafeDoomPath, PackBuildError, parseDoomPackManifest, readCollectionFile, DOOM_ARCHIVE_LIMITS, sourceFromZip, validateDoomPack, writeZip, type PackSource } from '../src/building.js';
import { nodePackTools } from '../src/node.js';

const sha = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const bytes = (s: string) => new TextEncoder().encode(s);
const iwad = (fill: string) => bytes(`IWAD${fill}`);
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

describe('finding the games in a DOOM pack', () => {
  it('takes each recognised game file once, shallowest first, in a fixed order', () => {
    expect(findDoomGames(['freedoom-0.13.0/freedoom2.wad', 'freedoom-0.13.0/freedoom1.wad', 'freedoom-0.13.0/extra/freedoom1.wad', 'notes.txt', 'mod.wad'])).toEqual([
      { id: 'freedoom1', title: 'Freedoom: Phase 1', file: 'freedoom-0.13.0/freedoom1.wad' },
      { id: 'freedoom2', title: 'Freedoom: Phase 2', file: 'freedoom-0.13.0/freedoom2.wad' },
    ]);
    expect(findDoomGames(['DOOM2.WAD'])).toEqual([{ id: 'doom2', title: 'DOOM II', file: 'DOOM2.WAD' }]);
    expect(findDoomGames(['heretic.wad', 'readme.txt'])).toEqual([]);
  });

  it('accepts recognised names in plain folders and refuses anything else', () => {
    expect(isSafeDoomPath('freedoom1.wad')).toBe(true);
    expect(isSafeDoomPath('games/Freedoom/freedoom2.wad')).toBe(true);
    for (const path of ['mod.wad', '../freedoom1.wad', 'a/b/c/d/e/freedoom1.wad', '.hidden/freedoom1.wad', 'x/ freedoom1.wad', '']) expect(isSafeDoomPath(path)).toBe(false);
  });
});

describe('building a DOOM pack', () => {
  it('is registered, keeps only the game files, and passes its own device check', async () => {
    expect(findPackType('doom')).toBe(doomPackType);
    const built = buildPack(memory({ 'freedoom1.wad': iwad('one'), 'freedoom2.wad': iwad('two'), 'manual.pdf': bytes('%PDF'), 'mod.wad': bytes('PWADx') }), doomPackType, nodePackTools);
    expect(built.manifest.format).toBe('ludexa-doom-pack/1');
    expect(built.manifest.games).toEqual([
      { id: 'freedoom1', title: 'Freedoom: Phase 1', file: 'freedoom1.wad' },
      { id: 'freedoom2', title: 'Freedoom: Phase 2', file: 'freedoom2.wad' },
    ]);
    expect(built.manifest.files.map((f) => f.path)).toEqual(['freedoom1.wad', 'freedoom2.wad']);
    expect(built.skipped).toEqual(['manual.pdf', 'mod.wad']);
    await expect(doomPackType.validateBuilt!(built.zip)).resolves.toBeUndefined();
  });

  it('reads the release zip as published, with its top folder', async () => {
    const source = await sourceFromZip(zipOf({ 'freedoom-0.13.0/freedoom1.wad': iwad('one'), 'freedoom-0.13.0/CREDITS.txt': bytes('people') }), doomPackType);
    const built = buildPack(source, doomPackType, nodePackTools, { title: 'Freedoom' });
    expect(built.manifest.title).toBe('Freedoom');
    expect(built.manifest.games).toEqual([{ id: 'freedoom1', title: 'Freedoom: Phase 1', file: 'freedoom-0.13.0/freedoom1.wad' }]);
  });

  it('refuses files with no game, an add-on under a game name, a non-WAD and two copies of a game', () => {
    expect(refusal(() => buildPack(memory({ 'notes.txt': bytes('hi') }), doomPackType, nodePackTools)).code).toBe('not_game_files');
    const addOn = refusal(() => buildPack(memory({ 'doom2.wad': bytes('PWADlevels') }), doomPackType, nodePackTools));
    expect(addOn.code).toBe('bad_type');
    expect(addOn.message).toContain('add-on');
    expect(refusal(() => buildPack(memory({ 'doom2.wad': bytes('not a wad') }), doomPackType, nodePackTools)).code).toBe('bad_type');
    expect(refusal(() => buildPack(memory({ 'a/doom2.wad': iwad('1'), 'b/doom2.wad': iwad('2') }), doomPackType, nodePackTools)).code).toBe('not_game_files');
  });
});

describe('checking a DOOM pack on the device', () => {
  const good = () => buildPack(memory({ 'freedoom1.wad': iwad('phase-one-bytes') }), doomPackType, nodePackTools);

  it('accepts a good pack and reads its game file', async () => {
    const { zip } = good();
    const manifest = await validateDoomPack(zip, sha);
    expect(manifest.games[0]?.file).toBe('freedoom1.wad');
    expect(new TextDecoder().decode((await readCollectionFile(zip, 'freedoom1.wad', DOOM_ARCHIVE_LIMITS))!)).toBe('IWADphase-one-bytes');
    expect(await readCollectionFile(zip, 'doom2.wad', DOOM_ARCHIVE_LIMITS)).toBeNull();
  });

  it('refuses a changed file, an extra file, a missing manifest and a broken archive', async () => {
    const { manifest } = good();
    const json = bytes(JSON.stringify(manifest));
    const code = async (zip: Uint8Array) => (await validateDoomPack(zip, sha).then(() => 'accepted', (e: unknown) => (e instanceof CollectionPackError ? e.code : String(e))));
    expect(await code(zipOf({ 'pack.json': json, 'freedoom1.wad': iwad('changed-bytes!!') }))).toBe('checksum');
    expect(await code(zipOf({ 'pack.json': json, 'freedoom1.wad': iwad('phase-one-bytes'), 'extra.txt': bytes('x') }))).toBe('extra_file');
    expect(await code(zipOf({ 'freedoom1.wad': iwad('phase-one-bytes') }))).toBe('not_a_pack');
    expect(await code(bytes('not a zip at all'))).toBe('bad_zip');
  });

  it('refuses a manifest naming a game the pack does not hold or a file the engine does not know', () => {
    const { manifest } = good();
    const missing = { ...manifest, games: [{ id: 'doom2', title: 'DOOM II', file: 'doom2.wad' }] };
    expect(() => parseDoomPackManifest(missing)).toThrow(CollectionPackError);
    const unknown = { ...manifest, files: [{ ...manifest.files[0]!, path: 'mod.wad' }] };
    expect(() => parseDoomPackManifest(unknown)).toThrow(/mod\.wad/);
    expect(() => parseDoomPackManifest({ ...manifest, format: 'other' })).toThrow(CollectionPackError);
  });
});
