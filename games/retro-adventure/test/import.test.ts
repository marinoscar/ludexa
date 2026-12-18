// #96: importing the owner's game files. Every archive here is built in the test from the
// cleared fixture pack or from bytes made here; no restricted file is read or written.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { activePack, type PackChoice } from '../src/content/active-pack';
import { PRACTICE_PACK_ID } from '../src/content/bundled';
import { ARCHIVE_LIMITS, IMPORT_ERROR_TEXT, PackImportError, validatePackArchive, type PackImportErrorCode } from '../src/content/import';
import { importPackFile } from '../src/content/import-pack';
import { parsePackManifest, PACK_LIMITS } from '../src/content/manifest';
import { hasPersonalPack, personalPackSource } from '../src/content/personal';
import { hasRoomFor, PACK_DB, personalPackStore } from '../src/content/personal-store';
import { levelMapPath, REQUIRED_ASSETS } from '../src/content/required-assets';
import { listZip, readZipEntry } from '../src/content/zip';
import { buildZip, packZip, personalFixture, sha256Hex, type FixtureManifest } from './zip-builder';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const practiceManifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'pack-original', 'pack.json'), 'utf8')) as FixtureManifest;

async function refusal(archive: Uint8Array): Promise<PackImportErrorCode | 'accepted'> {
  try {
    await validatePackArchive(archive);
    return 'accepted';
  } catch (error) {
    if (error instanceof PackImportError) return error.code;
    throw error;
  }
}

/** A personal fixture with one file's bytes (and its manifest entry) replaced. */
function withFile(path: string, data: Uint8Array, fixHash = true) {
  const { manifest, files } = personalFixture();
  files.set(path, data);
  const entry = manifest.files.find((f) => f.path === path);
  if (entry && fixHash) Object.assign(entry, { bytes: data.byteLength, sha256: sha256Hex(data) });
  if (!entry) manifest.files.push({ path, bytes: data.byteLength, sha256: sha256Hex(data) });
  return packZip(manifest, files);
}

describe('the pack format (#96)', () => {
  it('requires the engine’s files: the practice pack’s, apart from its level maps', () => {
    expect([...REQUIRED_ASSETS].sort()).toEqual(practiceManifest.files.map((f) => f.path).filter((p) => !p.startsWith('assets/maps/')).sort());
    expect(levelMapPath(7)).toBe('assets/maps/level7.json');
    expect(practiceManifest.contentPackId).toBe(PRACTICE_PACK_ID);
  });

  it('every refusal has plain words', () => {
    for (const text of Object.values(IMPORT_ERROR_TEXT)) expect(text.length).toBeGreaterThan(10);
  });
});

describe('a valid import (#96)', () => {
  it('accepts the cleared fixture pack as a personal pack, and its files match', async () => {
    const { manifest, files } = personalFixture();
    const progress: number[] = [];
    const pack = await validatePackArchive(packZip(manifest, files), { onProgress: (p) => progress.push(p) });
    expect(pack.manifest.contentPackId).toBe('fixture-personal');
    expect(pack.files.size).toBe(manifest.files.length);
    expect(sha256Hex(pack.files.get('assets/gfx/kid.png')!)).toBe(manifest.files.find((f) => f.path === 'assets/gfx/kid.png')!.sha256);
    expect(progress.at(-1)).toBe(1);
  });

  it('unwraps one folder and skips the leftovers some systems add', async () => {
    const { manifest, files } = personalFixture();
    const archive = packZip(manifest, files, {
      folder: 'My pack',
      extra: [
        { name: '__MACOSX/My pack/._pack.json', data: new Uint8Array([0, 5, 22, 7]) },
        { name: 'My pack/.DS_Store', data: new Uint8Array([0, 0, 0, 1]) },
        { name: 'My pack/assets/', data: new Uint8Array(0), method: 0 },
      ],
    });
    expect(await refusal(archive)).toBe('accepted');
  });
});

describe('refused archives (#96, OFF-04, SEC-01)', () => {
  const png = personalFixture().files.get('assets/gfx/kid.png')!;
  it('refuses what is not a ZIP, or a ZIP feature it does not read', async () => {
    expect(await refusal(new TextEncoder().encode('just text, not an archive at all'))).toBe('not_a_zip');
    expect(await refusal(buildZip([{ name: 'pack.json', data: new Uint8Array([1]), zip64: true }]))).toBe('unsupported');
    expect(await refusal(buildZip([{ name: 'pack.json', data: new Uint8Array([1]), flags: 0x0801 }]))).toBe('encrypted');
  });

  it('refuses paths that climb out, absolute paths, backslashes and links', async () => {
    for (const name of ['../evil.png', 'assets/../../evil.png', '/etc/evil.png', 'C:/evil.png', 'assets\\evil.png', 'assets/./x.png']) {
      expect(await refusal(buildZip([{ name, data: png }])), name).toBe('unsafe_path');
    }
    expect(await refusal(buildZip([{ name: 'assets/gfx/link.png', data: new TextEncoder().encode('/etc/passwd'), externalAttrs: (0o120777 << 16) >>> 0 }]))).toBe('unsafe_path');
  });

  it('refuses decompression bombs: a huge ratio, or more bytes than declared', async () => {
    const zeros = new Uint8Array(8 * 1024 * 1024);
    expect(await refusal(buildZip([{ name: 'pack.json', data: zeros }]))).toBe('bomb');
    const { manifest } = personalFixture();
    // Declare pack.json smaller than it inflates to: the inflater stops at the declared size.
    const items = [{ name: 'pack.json', data: new TextEncoder().encode(JSON.stringify(manifest)), declaredSize: 10 }];
    expect(await refusal(buildZip(items))).toBe('bomb');
  });

  it('refuses an oversized archive or entry before reading it', async () => {
    expect(await refusal(buildZip([{ name: 'assets/big.png', data: new Uint8Array(4), declaredSize: PACK_LIMITS.fileBytes + 1, method: 0 }]))).toMatch(/too_large|corrupt/);
    expect(() => listZip(new Uint8Array(ARCHIVE_LIMITS.maxArchiveBytes + 1), ARCHIVE_LIMITS)).toThrow(/too_large/);
  });

  it('refuses scripts and pages, listed or not', async () => {
    const { manifest, files } = personalFixture();
    expect(await refusal(packZip(manifest, files, { extra: [{ name: 'index.html', data: new TextEncoder().encode('<html></html>') }] }))).toBe('script');
    expect(await refusal(packZip(manifest, files, { extra: [{ name: 'assets/run.js', data: new TextEncoder().encode('alert(1)') }] }))).toBe('script');
    expect(await refusal(packZip(manifest, files, { extra: [{ name: 'assets/gfx/logo.svg', data: new TextEncoder().encode('<svg/>') }] }))).toBe('script');
  });

  it('refuses an unlisted file, a missing file and a missing level map', async () => {
    const { manifest, files } = personalFixture();
    expect(await refusal(packZip(manifest, files, { extra: [{ name: 'assets/gfx/extra.png', data: png }] }))).toBe('unexpected_file');
    const missing = new Map(files);
    missing.delete('assets/gfx/kid.png');
    expect(await refusal(packZip(manifest, missing))).toBe('missing_file');
    const noRequired = { ...manifest, files: manifest.files.filter((f) => f.path !== 'assets/sfx/32_Beep.wav') };
    const fewer = new Map(files);
    fewer.delete('assets/sfx/32_Beep.wav');
    expect(await refusal(packZip(noRequired, fewer))).toBe('missing_file');
    const extraLevel = { ...manifest, levels: [...manifest.levels, { number: 4, name: 'Four' }] };
    expect(await refusal(packZip(extraLevel, files))).toBe('missing_file');
  });

  it('refuses a wrong size, a wrong hash and a file that is not what its name says', async () => {
    const { manifest, files } = personalFixture();
    const sized = structuredClone(manifest);
    sized.files.find((f) => f.path === 'assets/gfx/kid.png')!.bytes += 1;
    expect(await refusal(packZip(sized, files))).toBe('size_mismatch');
    const hashed = structuredClone(manifest);
    hashed.files.find((f) => f.path === 'assets/gfx/kid.png')!.sha256 = '0'.repeat(64);
    expect(await refusal(packZip(hashed, files))).toBe('hash_mismatch');
    const wav = files.get('assets/sfx/32_Beep.wav')!;
    expect(await refusal(withFile('assets/gfx/kid.png', wav))).toBe('bad_content');
    expect(await refusal(withFile('assets/maps/level1.json', new TextEncoder().encode('{ not json')))).toBe('bad_content');
    expect(await refusal(withFile('assets/font/prince.fnt', new TextEncoder().encode('<script>alert(1)</script>')))).toBe('bad_content');
    // A PNG header claiming 100000 × 100000 pixels: refused before any decode.
    const huge = png.slice();
    new DataView(huge.buffer).setUint32(16, 100000);
    expect(await refusal(withFile('assets/gfx/kid.png', huge))).toBe('bad_content');
  });

  it('refuses a manifest that is missing, invalid or not personal', async () => {
    const { manifest, files } = personalFixture();
    expect(await refusal(buildZip([{ name: 'assets/gfx/kid.png', data: png }]))).toBe('no_manifest');
    expect(await refusal(packZip({ ...manifest, format: 'other' }, files))).toBe('bad_manifest');
    expect(await refusal(packZip({ ...manifest, kind: 'practice' }, files))).toBe('not_personal');
  });

  it('refuses a damaged archive (CRC)', async () => {
    const data = new TextEncoder().encode('{"a":1}');
    const archive = buildZip([{ name: 'pack.json', data, crc: 12345 }]);
    const [entry] = listZip(archive, ARCHIVE_LIMITS);
    await expect(readZipEntry(archive, entry!)).rejects.toThrow(/corrupt/);
  });
});

describe('storage (#96)', () => {
  it('stores in its own database, reads back verified bytes, and removes', async () => {
    const factory = new IDBFactory();
    const store = personalPackStore(factory);
    expect(await store.manifest()).toBeNull();
    const { manifest, files } = personalFixture();
    const pack = await validatePackArchive(packZip(manifest, files));
    await store.save(pack.manifest, pack.files);
    expect((await store.manifest())?.contentPackId).toBe('fixture-personal');
    expect(await hasPersonalPack(store)).toBe(true);
    const source = personalPackSource(pack.manifest, store);
    expect(sha256Hex(await source.read('assets/gfx/kid.png'))).toBe(sha256Hex(files.get('assets/gfx/kid.png')!));
    await expect(source.read('../secret')).rejects.toThrow();
    const names = (await factory.databases()).map((d) => d.name);
    expect(names).toEqual([PACK_DB]);
    await store.remove();
    expect(await store.manifest()).toBeNull();
  });

  it('a failed save leaves the previous pack whole', async () => {
    const store = personalPackStore(new IDBFactory());
    const { manifest, files } = personalFixture();
    const pack = await validatePackArchive(packZip(manifest, files));
    await store.save(pack.manifest, pack.files);
    const partial = new Map(pack.files);
    partial.delete('assets/gfx/kid.png');
    const other = parsePackManifest({ ...pack.manifest, contentPackId: 'other-pack' });
    await expect(store.save(other, partial)).rejects.toThrow();
    expect((await store.manifest())?.contentPackId).toBe('fixture-personal');
    expect((await store.read('assets/gfx/kid.png')).byteLength).toBe(files.get('assets/gfx/kid.png')!.byteLength);
  });

  it('a file changed in storage fails its hash instead of playing', async () => {
    const factory = new IDBFactory();
    const store = personalPackStore(factory);
    const { manifest, files } = personalFixture();
    const pack = await validatePackArchive(packZip(manifest, files));
    await store.save(pack.manifest, pack.files);
    const tampered = { ...store, read: async () => new Uint8Array([1, 2, 3]) };
    await expect(personalPackSource(pack.manifest, tampered).read('assets/gfx/kid.png')).rejects.toThrow(/size_mismatch|hash_mismatch/);
  });

  it('says whether there is room, and assumes room when the browser does not say', async () => {
    expect(await hasRoomFor(100, { estimate: async () => ({ quota: 1000, usage: 0 }) })).toBe(true);
    expect(await hasRoomFor(100, { estimate: async () => ({ quota: 1000, usage: 950 }) })).toBe(false);
    expect(await hasRoomFor(100, undefined)).toBe(true);
    expect(await hasRoomFor(100, { estimate: async () => Promise.reject(new Error('no')) })).toBe(true);
  });
});

describe('the import flow (#96)', () => {
  const file = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]);
  it('imports in the same thread when there is no worker, and is then ready', async () => {
    const store = personalPackStore(new IDBFactory());
    const { manifest, files } = personalFixture();
    const imported = await importPackFile(file(packZip(manifest, files)), { store, startWorker: () => null, roomFor: async () => true });
    expect(imported.title).toBe('Fixture personal pack');
    expect(await hasPersonalPack(store)).toBe(true);
  });

  it('a refusal or a full device leaves the previous files as they were', async () => {
    const store = personalPackStore(new IDBFactory());
    const { manifest, files } = personalFixture();
    await importPackFile(file(packZip(manifest, files)), { store, startWorker: () => null, roomFor: async () => true });
    await expect(importPackFile(file(new Uint8Array([1, 2, 3])), { store, startWorker: () => null })).rejects.toMatchObject({ code: 'not_a_zip' });
    const second = { ...manifest, contentPackId: 'second-pack' };
    await expect(importPackFile(file(packZip(second, files)), { store, startWorker: () => null, roomFor: async () => false })).rejects.toMatchObject({ code: 'quota' });
    expect((await store.manifest())?.contentPackId).toBe('fixture-personal');
  });
});

describe('which pack plays (#96)', () => {
  const choice = (id: string, version = '1.0.0'): PackChoice => ({ manifest: { contentPackId: id, contentVersion: version } as never, source: async () => ({}) as never });
  const deps = (personal: PackChoice | null) => ({ practice: async () => choice(PRACTICE_PACK_ID), personal: async () => personal });
  it('training plays the practice pack; a new campaign plays the import when there is one', async () => {
    const mine = choice('fixture-personal');
    expect((await activePack({ contentPackId: null, contentVersion: null }, 'training', deps(mine))) as unknown).toMatchObject({ kind: 'ok', pack: { manifest: { contentPackId: PRACTICE_PACK_ID } } });
    expect(await activePack({ contentPackId: null, contentVersion: null }, 'classic', deps(mine))).toMatchObject({ kind: 'ok', pack: { manifest: { contentPackId: 'fixture-personal' } } });
    expect(await activePack({ contentPackId: null, contentVersion: null }, 'classic', deps(null))).toMatchObject({ kind: 'ok', pack: { manifest: { contentPackId: PRACTICE_PACK_ID } } });
  });

  it('a saved campaign plays only its own pack, else asks for it', async () => {
    const bound = { contentPackId: 'fixture-personal', contentVersion: '1.0.0' };
    expect(await activePack(bound, 'classic', deps(choice('fixture-personal')))).toMatchObject({ kind: 'ok' });
    expect(await activePack(bound, 'classic', deps(null))).toEqual({ kind: 'needsContent', packId: 'fixture-personal', version: '1.0.0' });
    expect(await activePack(bound, 'classic', deps(choice('fixture-personal', '2.0.0')))).toMatchObject({ kind: 'needsContent' });
    expect(await activePack({ contentPackId: PRACTICE_PACK_ID, contentVersion: '1.0.0' }, 'relaxed', deps(choice('fixture-personal')))).toMatchObject({ kind: 'ok', pack: { manifest: { contentPackId: PRACTICE_PACK_ID } } });
  });
});
