// E05.4 (#172): the DOS games pack. Fixtures are invented bytes and file names,
// never a real game's files.
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { buildPack, DosPackError, dosGamesPackType, findDosGames, findPackType, isSafeDosPath, PackBuildError, parseDosPackManifest, readDosGameFiles, sourceFromZip, validateDosPack, writeZip, type PackSource } from '../src/building.js';
import { nodePackTools } from '../src/node.js';

const sha = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const bytes = (s: string) => new TextEncoder().encode(s);
const memory = (files: Record<string, string>): PackSource => ({ list: () => Object.keys(files).sort(), read: (p) => bytes(files[p]!) });
const zipOf = (files: Record<string, string | Uint8Array>) => writeZip(Object.entries(files).map(([path, data]) => ({ path, data: typeof data === 'string' ? bytes(data) : data })), (d) => deflateRawSync(d));

describe('finding the games in a DOS pack', () => {
  it('takes every shallowest folder with a program, and picks the program to start', () => {
    const games = findDosGames([
      'Probe/PROBE.COM',
      'Probe/SAVE/README.TXT',
      'Sky Quest/INSTALL.EXE',
      'Sky Quest/SQ.EXE',
      'Sky Quest/DATA/TOOLS/EXTRA.EXE',
      'TOWER/TOWER.BAT',
      'TOWER/TOWER.EXE',
      'readme.txt',
    ]);
    expect(games).toEqual([
      { id: 'probe', title: 'Probe', dir: 'Probe', start: 'PROBE.COM' },
      { id: 'sky-quest', title: 'Sky Quest', dir: 'Sky Quest', start: 'SQ.EXE' },
      { id: 'tower', title: 'Tower', dir: 'TOWER', start: 'TOWER.EXE' },
    ]);
  });

  it('treats programs at the top as one game, and falls back to a setup program only when alone', () => {
    expect(findDosGames(['GAME.EXE', 'DATA/LEVEL.DAT'], 'Arcade')).toEqual([{ id: 'arcade', title: 'Arcade', dir: '', start: 'GAME.EXE' }]);
    expect(findDosGames(['x/SETUP.EXE'])[0]?.start).toBe('SETUP.EXE');
    expect(findDosGames(['readme.txt', 'x/notes.doc'])).toEqual([]);
  });

  it('gives duplicate titles distinct ids', () => {
    expect(findDosGames(['a/game/RUN.EXE', 'b/game/RUN.EXE']).map((g) => g.id)).toEqual(['game', 'game-2']);
  });

  it('accepts plain DOS-style paths and refuses unsafe ones', () => {
    expect(isSafeDosPath('Sky Quest/DATA/LEVEL1.DAT')).toBe(true);
    expect(isSafeDosPath('a/../b')).toBe(false);
    expect(isSafeDosPath('a/.hidden')).toBe(false);
    expect(isSafeDosPath('a/b\\c')).toBe(false);
    expect(isSafeDosPath('trailing /x')).toBe(false);
  });
});

describe('building a DOS pack (the server)', () => {
  it('is registered, builds a pack of any file types with its games, and passes its own device check', async () => {
    expect(findPackType('dos-games')).toBe(dosGamesPackType);
    const built = buildPack(memory({ 'Probe/PROBE.COM': 'MZ', 'Probe/LEVEL.DAT': 'data', 'Probe/.git/x': 'skip' }), dosGamesPackType, nodePackTools);
    expect(built.manifest.format).toBe('ludexa-dos-pack/1');
    expect(built.manifest.games).toEqual([{ id: 'probe', title: 'Probe', dir: 'Probe', start: 'PROBE.COM' }]);
    expect(built.manifest.files.map((f) => f.path)).toEqual(['Probe/LEVEL.DAT', 'Probe/PROBE.COM']);
    await expect(dosGamesPackType.validateBuilt!(built.zip)).resolves.toBeUndefined();
  });

  it('refuses files with no program to start', () => {
    try {
      buildPack(memory({ 'docs/readme.txt': 'hello' }), dosGamesPackType, nodePackTools);
      throw new Error('expected a refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(PackBuildError);
      expect((error as PackBuildError).code).toBe('not_game_files');
    }
  });

  it('reads a Git-style archive, keeping its top folder as part of each game folder', async () => {
    const source = await sourceFromZip(zipOf({ 'repo-main/probe/PROBE.COM': 'MZ', 'repo-main/README.md': '# x' }), dosGamesPackType);
    const built = buildPack(source, dosGamesPackType, nodePackTools);
    expect(built.manifest.games).toEqual([{ id: 'probe', title: 'Probe', dir: 'repo-main/probe', start: 'PROBE.COM' }]);
  });
});

describe('checking a DOS pack on the device', () => {
  const good = () => buildPack(memory({ 'Probe/PROBE.COM': 'MZ-probe', 'Probe/SAVE/A.DAT': 'aaa', 'Other/RUN.EXE': 'MZ-run' }), dosGamesPackType, nodePackTools);

  it('accepts a good pack and reads one game’s files relative to its folder', async () => {
    const pack = good();
    const manifest = await validateDosPack(pack.zip, sha);
    expect(manifest.games.map((g) => g.id)).toEqual(['other', 'probe']);
    const files = await readDosGameFiles(pack.zip, manifest.games.find((g) => g.id === 'probe')!);
    expect(files.map((f) => f.path).sort()).toEqual(['PROBE.COM', 'SAVE/A.DAT']);
    expect(new TextDecoder().decode(files.find((f) => f.path === 'PROBE.COM')!.contents)).toBe('MZ-probe');
  });

  it('refuses a changed file, an extra file, a missing manifest and a broken archive', async () => {
    const pack = good();
    const manifest = JSON.stringify(pack.manifest);
    const code = async (zip: Uint8Array) => {
      try {
        await validateDosPack(zip, sha);
        return 'accepted';
      } catch (error) {
        expect(error).toBeInstanceOf(DosPackError);
        return (error as DosPackError).code;
      }
    };
    expect(await code(zipOf({ 'pack.json': manifest, 'Probe/PROBE.COM': 'MZ-changed', 'Probe/SAVE/A.DAT': 'aaa', 'Other/RUN.EXE': 'MZ-run' }))).toBe('checksum');
    expect(await code(zipOf({ 'pack.json': manifest, 'Probe/PROBE.COM': 'MZ-probe', 'Probe/SAVE/A.DAT': 'aaa', 'Other/RUN.EXE': 'MZ-run', 'Other/EXTRA.EXE': 'x' }))).toBe('extra_file');
    expect(await code(zipOf({ 'Probe/PROBE.COM': 'MZ-probe' }))).toBe('not_a_pack');
    expect(await code(new Uint8Array([1, 2, 3]))).toBe('bad_zip');
  });

  it('refuses a manifest whose game starts a program the pack does not hold', () => {
    const manifest = { format: 'ludexa-dos-pack/1', contentPackId: 'dos-games', contentVersion: '1', title: 'DOS Games', files: [{ path: 'A/RUN.EXE', bytes: 1, sha256: 'a'.repeat(64) }], games: [{ id: 'a', title: 'A', dir: 'A', start: 'GO.EXE' }] };
    expect(() => parseDosPackManifest(manifest)).toThrow(/missing_file/);
    expect(() => parseDosPackManifest({ ...manifest, games: [] })).toThrow(/bad_manifest/);
    expect(() => parseDosPackManifest({ ...manifest, format: 'other' })).toThrow(/bad_manifest/);
  });
});
