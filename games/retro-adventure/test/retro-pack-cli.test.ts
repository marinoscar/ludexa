// #145: a pack built by `ludexa retro pack` (apps/cli/src/retro-pack.ts) imports in the
// game's real importer. The files are the cleared fixture pack's (CC0), with every sound
// given the original game's MP3 names and an MP3 header, as the upstream files have:
// never the original game's bytes.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { buildRetroPack, RetroPackError } from '../../../apps/cli/src/retro-pack';
import { validatePackArchive } from '../src/content/import';
import { provides } from '../src/content/required-assets';

const fixtureRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'pack-original');
const fixture = JSON.parse(readFileSync(join(fixtureRoot, 'pack.json'), 'utf8')) as { files: { path: string }[] };
/** A tiny MP3: an ID3v2 header, then one frame-sync byte pair. */
const MP3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x00]);

/** An "upstream-shaped" folder in memory: the fixture's files, sounds as .mp3, plus files the builder must skip. */
function upstreamShaped(extra: Record<string, Buffer> = {}): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const { path } of fixture.files) {
    if (/\.wav$/.test(path)) files.set(path.replace(/\.wav$/, '.mp3'), MP3);
    else files.set(path, readFileSync(join(fixtureRoot, path)));
  }
  files.set('assets/web/style.css', Buffer.from('body{}'));
  files.set('assets/maps/custom/level100.json', Buffer.from('{}'));
  files.set('assets/gfx/vga.pal', Buffer.from([1, 2, 3]));
  for (const [path, data] of Object.entries(extra)) files.set(path, data);
  return files;
}

const build = (files: Map<string, Buffer>, options = {}) =>
  buildRetroPack('/unused', options, (path) => files.get(path)!, () => [...files.keys()].sort());

describe('ludexa retro pack (#145)', () => {
  it('builds a pack the game imports, from MP3-named sounds, skipping what the game does not use', async () => {
    const pack = build(upstreamShaped());
    expect(pack.manifest.title).toBe('Prince of Persia');
    expect(pack.manifest.kind).toBe('personal');
    expect(pack.skipped).toEqual(['assets/gfx/vga.pal', 'assets/maps/custom/level100.json', 'assets/web/style.css']);
    const imported = await validatePackArchive(new Uint8Array(pack.zip));
    expect(imported.manifest.contentPackId).toBe('prince-of-persia');
    expect(imported.manifest.levels.map((l) => l.number)).toEqual(pack.manifest.levels.map((l) => l.number));
    expect(imported.files.has('assets/sfx/01_Free_fall_land.mp3')).toBe(true);
  });

  it('refuses a folder that is not the game files', () => {
    const files = upstreamShaped();
    files.delete('assets/gfx/kid.png');
    expect(() => build(files)).toThrow(RetroPackError);
  });

  it('refuses a name the game would refuse, and a bad id', () => {
    expect(() => build(upstreamShaped({ 'assets/gfx/bad name.png': Buffer.from([1]) }))).toThrow(/file name the game refuses/);
    expect(() => build(upstreamShaped(), { id: 'Not Valid' })).toThrow(/--id/);
  });

  it('refuses a file over the per-file limit', () => {
    expect(() => build(upstreamShaped({ 'assets/maps/huge.json': Buffer.alloc(16 * 1024 * 1024 + 1) }))).toThrow(/limit per file/);
  });
});

describe('a required sound in any format the engine plays (#145)', () => {
  it('accepts .wav, .mp3 or .ogg for a required sound, and nothing else', () => {
    expect(provides(new Set(['assets/sfx/20_Footsteps.mp3']), 'assets/sfx/20_Footsteps.wav')).toBe(true);
    expect(provides(new Set(['assets/music/03_Princess.ogg']), 'assets/music/03_Princess.wav')).toBe(true);
    expect(provides(new Set(['assets/sfx/20_Footsteps.png']), 'assets/sfx/20_Footsteps.wav')).toBe(false);
    expect(provides(new Set([]), 'assets/sfx/20_Footsteps.wav')).toBe(false);
    expect(provides(new Set(['assets/gfx/kid.json']), 'assets/gfx/kid.png')).toBe(false);
  });

  it('still refuses a pack missing a sound in every format', async () => {
    const files = upstreamShaped();
    files.delete('assets/sfx/20_Footsteps.mp3');
    await expect(validatePackArchive(new Uint8Array(build(files).zip))).rejects.toMatchObject({ code: 'missing_file' });
  });
});
