// #160: the shared pack builder. Fixtures are the cleared practice pack (CC0,
// games/retro-adventure/fixtures/pack-original), never the original game's files.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

import { buildPack, findPackType, PackBuildError, packTypes, registerPackType, retroAdventurePackType, sourceFromZip, validatePackArchive, writeZip, type PackSource, type PackType } from '../src/building.js';
import { buildPackNode, folderRoot, folderSource, nodePackTools } from '../src/node.js';

const here = __dirname;
const fixtureRoot = join(here, '..', '..', '..', 'games', 'retro-adventure', 'fixtures', 'pack-original');
/** The fixture pack's bytes as `ludexa retro pack` 0.4.0 wrote them (#145), before this package existed. */
const CLI_0_4_0_SHA256 = '9f4977b28b269f6680bd79c3fd69b18214104ecd43027215c3f345a56086cfc6';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fixtureFiles = (): Map<string, Uint8Array> => {
  const source = folderSource(fixtureRoot, 'assets');
  return new Map(source.list().map((path) => [path, new Uint8Array(source.read(path))]));
};
const memory = (files: Map<string, Uint8Array>): PackSource => ({ list: () => [...files.keys()].sort(), read: (path) => files.get(path)! });
const zipOf = (files: Map<string, Uint8Array>, prefix = '') => writeZip([...files].map(([path, data]) => ({ path: `${prefix}${path}`, data })), (d) => deflateRawSync(d));

const refusal = (run: () => unknown): PackBuildError => {
  try {
    run();
  } catch (error) {
    if (error instanceof PackBuildError) return error;
    throw error;
  }
  throw new Error('expected a PackBuildError');
};
const asyncRefusal = async (run: () => Promise<unknown>): Promise<PackBuildError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof PackBuildError) return error;
    throw error;
  }
  throw new Error('expected a PackBuildError');
};

describe('buildPack, the retro-adventure type (#160)', () => {
  it('builds the fixture pack byte for byte as the CLI did before the move', () => {
    const pack = buildPackNode(folderSource(folderRoot(fixtureRoot, 'assets')!, 'assets'), retroAdventurePackType);
    expect(sha(pack.zip)).toBe(CLI_0_4_0_SHA256);
    expect(pack.manifest).toMatchObject({ format: 'ludexa-retro-pack/1', contentPackId: 'prince-of-persia', title: 'Prince of Persia', kind: 'personal' });
  });

  it('makes a pack the device importer accepts', async () => {
    const pack = buildPackNode(memory(fixtureFiles()), retroAdventurePackType, { id: 'my-copy', title: 'My copy' });
    const imported = await validatePackArchive(pack.zip);
    expect(imported.manifest.contentPackId).toBe('my-copy');
    expect(imported.files.size).toBe(pack.manifest.files.length);
  });

  it('builds from a zip of the folder, a repository download or the pack itself', async () => {
    const plain = buildPackNode(memory(fixtureFiles()), retroAdventurePackType);
    for (const archive of [zipOf(fixtureFiles()), zipOf(fixtureFiles(), 'Game-main/'), plain.zip]) {
      const pack = buildPackNode(await sourceFromZip(archive, retroAdventurePackType), retroAdventurePackType);
      expect(sha(pack.zip)).toBe(sha(plain.zip));
    }
  });

  it('skips the web page, community levels, other types and dot files, and reports them', async () => {
    const files = fixtureFiles();
    files.set('assets/web/app.js', new TextEncoder().encode('alert(1)'));
    files.set('assets/maps/custom/level100.json', new TextEncoder().encode('{}'));
    files.set('assets/gfx/vga.pal', new Uint8Array([1, 2]));
    files.set('README.md', new TextEncoder().encode('# readme'));
    files.set('.github/workflow.yml', new TextEncoder().encode('x'));
    const pack = buildPackNode(await sourceFromZip(zipOf(files), retroAdventurePackType), retroAdventurePackType);
    expect(pack.skipped).toEqual(['README.md', 'assets/gfx/vga.pal', 'assets/maps/custom/level100.json', 'assets/web/app.js']);
    expect(sha(pack.zip)).toBe(CLI_0_4_0_SHA256);
  });
});

describe('each refusal has a closed code (#160)', () => {
  it('bad_path: a name the game refuses, and a path out of the folder in an archive', async () => {
    const files = fixtureFiles();
    files.set('assets/gfx/bad name.png', new Uint8Array([1]));
    expect(refusal(() => buildPackNode(memory(files), retroAdventurePackType)).code).toBe('bad_path');
    const traversal = writeZip([{ path: '../escape.png', data: new Uint8Array([1]) }], (d) => deflateRawSync(d));
    expect((await asyncRefusal(() => sourceFromZip(traversal, retroAdventurePackType))).code).toBe('bad_path');
  });

  it('too_large: one file over the per-file limit', () => {
    const files = fixtureFiles();
    files.set('assets/maps/huge.json', new Uint8Array(retroAdventurePackType.limits.fileBytes + 1));
    const error = refusal(() => buildPackNode(memory(files), retroAdventurePackType));
    expect(error.code).toBe('too_large');
    expect(error.detail).toBe('assets/maps/huge.json');
  });

  it('zip_bomb: an entry that inflates far beyond its compressed size', async () => {
    const bomb = writeZip([{ path: 'assets/maps/level1.json', data: new Uint8Array(4 * 1024 * 1024) }], (d) => deflateRawSync(d));
    expect((await asyncRefusal(() => sourceFromZip(bomb, retroAdventurePackType))).code).toBe('zip_bomb');
  });

  it('missing_required: a file the game needs to start, in every sound format', () => {
    const files = fixtureFiles();
    files.delete('assets/sfx/20_Footsteps.wav');
    const error = refusal(() => buildPackNode(memory(files), retroAdventurePackType));
    expect(error).toMatchObject({ code: 'missing_required', detail: 'assets/sfx/20_Footsteps.wav' });
    files.set('assets/sfx/20_Footsteps.mp3', new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]));
    expect(() => buildPackNode(memory(files), retroAdventurePackType)).not.toThrow();
  });

  it('missing_required can be left to the importer (the CLI, as in #145)', () => {
    const files = fixtureFiles();
    files.delete('assets/sfx/20_Footsteps.wav');
    expect(() => buildPackNode(memory(files), retroAdventurePackType, { checkRequired: false })).not.toThrow();
  });

  it('bad_type: bytes that are not what the extension says', () => {
    const files = fixtureFiles();
    files.set('assets/gfx/kid.png', new TextEncoder().encode('<script>alert(1)</script>'));
    expect(refusal(() => buildPackNode(memory(files), retroAdventurePackType))).toMatchObject({ code: 'bad_type', detail: 'assets/gfx/kid.png' });
  });

  it('not_game_files: the wrong folder', () => {
    const files = fixtureFiles();
    files.delete('assets/maps/level1.json');
    expect(refusal(() => buildPackNode(memory(files), retroAdventurePackType)).code).toBe('not_game_files');
  });

  it('bad_option: an id, title or version a pack may not carry', () => {
    expect(refusal(() => buildPackNode(memory(fixtureFiles()), retroAdventurePackType, { id: 'Not Valid' })).detail).toBe('id');
    expect(refusal(() => buildPackNode(memory(fixtureFiles()), retroAdventurePackType, { title: ' ' })).detail).toBe('title');
    expect(refusal(() => buildPackNode(memory(fixtureFiles()), retroAdventurePackType, { version: '../1' })).detail).toBe('version');
  });

  it('too_many_files and bad_zip', async () => {
    const tiny: PackType = { ...retroAdventurePackType, id: 'tiny', limits: { ...retroAdventurePackType.limits, files: 5 } };
    expect(refusal(() => buildPackNode(memory(fixtureFiles()), tiny)).code).toBe('too_many_files');
    expect((await asyncRefusal(() => sourceFromZip(new TextEncoder().encode('not a zip at all, just text'), retroAdventurePackType))).code).toBe('bad_zip');
  });

  it('recovers: the same source, corrected, builds after a refusal', () => {
    const files = fixtureFiles();
    const kid = files.get('assets/gfx/kid.png')!;
    files.set('assets/gfx/kid.png', new Uint8Array([1, 2, 3]));
    expect(refusal(() => buildPackNode(memory(files), retroAdventurePackType)).code).toBe('bad_type');
    files.set('assets/gfx/kid.png', kid);
    expect(sha(buildPackNode(memory(files), retroAdventurePackType).zip)).toBe(CLI_0_4_0_SHA256);
  });
});

describe('the pack-type registry is generic (#160)', () => {
  let remove: (() => void) | undefined;
  afterEach(() => remove?.());

  it('holds retro-adventure from the start and refuses a duplicate id', () => {
    expect(findPackType('retro-adventure')).toBe(retroAdventurePackType);
    expect(() => registerPackType(retroAdventurePackType)).toThrow(/already registered/);
    expect(() => registerPackType({ ...retroAdventurePackType, id: 'Bad Id' })).toThrow(/lowercase/);
  });

  it('builds a second, test-only type with its own files, limits and manifest fields', async () => {
    const wordGame: PackType = {
      id: 'test-word-game',
      format: 'ludexa-test-pack/1',
      kind: 'personal',
      allowedExtensions: ['txt'],
      limits: { files: 10, fileBytes: 1024, totalBytes: 4096 },
      landmarks: ['words/list.txt'],
      requiredFiles: ['words/list.txt', 'words/rules.txt'],
      defaults: { id: 'words', title: 'Words', version: '2' },
      select: (path) => path.startsWith('words/'),
      isSafePath: (path) => /^words\/[a-z]+\.txt$/.test(path),
      checkContent: (_path, bytes) => (bytes.includes(0) ? 'binary' : null),
      describe: (paths) => ({ lists: paths.length }),
    };
    remove = registerPackType(wordGame);
    expect(packTypes().map((t) => t.id)).toEqual(['retro-adventure', 'dos-games', 'doom', 'scummvm', 'test-word-game']);
    const files = new Map([
      ['words/list.txt', new TextEncoder().encode('apple\npear\n')],
      ['words/rules.txt', new TextEncoder().encode('five letters\n')],
      ['words/notes.md', new TextEncoder().encode('skipped')],
    ]);
    const pack = buildPack(memory(files), findPackType('test-word-game')!, nodePackTools);
    expect(pack.manifest).toMatchObject({ format: 'ludexa-test-pack/1', contentPackId: 'words', contentVersion: '2', lists: 2 });
    expect(pack.skipped).toEqual(['words/notes.md']);
    const fromZip = buildPack(await sourceFromZip(zipOf(files, 'download/'), wordGame), wordGame, nodePackTools);
    expect(sha(fromZip.zip)).toBe(sha(pack.zip));
    files.delete('words/rules.txt');
    expect(refusal(() => buildPack(memory(files), wordGame, nodePackTools)).code).toBe('missing_required');
    files.set('words/rules.txt', new Uint8Array([0]));
    expect(refusal(() => buildPack(memory(files), wordGame, nodePackTools)).code).toBe('bad_type');
  });
});

describe('the package boundary (#160)', () => {
  it('has no network, no dynamic code and no framework in its pure entry', () => {
    const dir = join(here, '..', 'src');
    for (const name of readdirSync(dir)) {
      const text = readFileSync(join(dir, name), 'utf8');
      expect(text, name).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\beval\(|new Function\(|\bimport\(/);
      expect(text, name).not.toMatch(/from '(?:@nestjs|react|@prisma|@marinoscar)/);
      if (name !== 'node.ts') expect(text, name).not.toMatch(/from 'node:/);
    }
  });
});
