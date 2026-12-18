import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isSafePackPath, PackManifestError, parsePackManifest, verifyPackFile } from '../src/content/manifest';

const root = new URL('../fixtures/pack-original/', import.meta.url);
const raw = JSON.parse(readFileSync(new URL('pack.json', root), 'utf8')) as Record<string, unknown> & { files: { path: string; bytes: number; sha256: string }[] };
const clone = () => JSON.parse(JSON.stringify(raw)) as typeof raw;
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as PackManifestError).code;
  }
  return 'none';
};

describe('pack manifest', () => {
  it('accepts the committed fixture pack and every file in it', async () => {
    const manifest = parsePackManifest(raw);
    expect(manifest.kind).toBe('practice');
    for (const f of manifest.files) await verifyPackFile(manifest, f.path, new Uint8Array(readFileSync(new URL(f.path, root))));
  });

  it('refuses a file whose bytes do not match its hash', async () => {
    const manifest = parsePackManifest(raw);
    const entry = manifest.files.find((f) => f.path.endsWith('level1.json'))!;
    const bytes = new Uint8Array(readFileSync(new URL(entry.path, root)));
    bytes[10] = bytes[10]! ^ 0xff;
    await expect(verifyPackFile(manifest, entry.path, bytes)).rejects.toMatchObject({ code: 'hash_mismatch' });
    await expect(verifyPackFile(manifest, entry.path, bytes.slice(1))).rejects.toMatchObject({ code: 'size_mismatch' });
    await expect(verifyPackFile(manifest, 'assets/maps/level9.json', bytes)).rejects.toMatchObject({ code: 'not_listed' });
  });

  it('refuses a malformed hash, a traversal, a hidden file, a script and a duplicate', () => {
    const tampered = clone();
    tampered.files[0]!.sha256 = 'not-a-hash';
    expect(code(() => parsePackManifest(tampered))).toBe('bad_hash');
    for (const [path, want] of [
      ['assets/../secret.json', 'bad_path'],
      ['/assets/a.png', 'bad_path'],
      ['assets/.hidden.png', 'bad_path'],
      ['assets\\gfx\\a.png', 'bad_path'],
      ['assets/gfx/run.js', 'bad_extension'],
      ['assets/gfx/page.html', 'bad_extension'],
    ] as const) {
      const m = clone();
      m.files[0]!.path = path;
      expect(code(() => parsePackManifest(m)), path).toBe(want);
    }
    const dup = clone();
    dup.files[1]!.path = dup.files[0]!.path;
    expect(code(() => parsePackManifest(dup))).toBe('duplicate_path');
  });

  it('refuses a wrong format, kind, id or oversized pack', () => {
    expect(code(() => parsePackManifest(null))).toBe('not_an_object');
    expect(code(() => parsePackManifest({ ...clone(), format: 'other/1' }))).toBe('wrong_format');
    expect(code(() => parsePackManifest({ ...clone(), kind: 'bundled' }))).toBe('bad_field');
    expect(code(() => parsePackManifest({ ...clone(), contentPackId: '../x' }))).toBe('bad_field');
    const big = clone();
    big.files[0]!.bytes = 17 * 1024 * 1024;
    expect(code(() => parsePackManifest(big))).toBe('too_large');
    const many = clone();
    many.files = Array.from({ length: 1001 }, (_, i) => ({ path: `assets/f${i}.png`, bytes: 1, sha256: '0'.repeat(64) }));
    expect(code(() => parsePackManifest(many))).toBe('too_many_files');
  });

  it('allows only data paths under assets/', () => {
    expect(isSafePackPath('assets/gfx/kid.png')).toBe(true);
    expect(isSafePackPath('assets/maps/level1.json')).toBe(true);
    expect(isSafePackPath('pack.json')).toBe(false);
    expect(isSafePackPath('assets/a/b/c/d/e.png')).toBe(false);
  });
});
