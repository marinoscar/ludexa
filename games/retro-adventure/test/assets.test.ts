import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetKeyError, bundledPackSource, checkAssetKey, manifestPackSource } from '../src/runtime/assets';
import { isLocalAssetUrl, LocalAssetError, readLocalAsset } from '../src/runtime/local-asset';
import { parsePackManifest } from '../src/content/manifest';

const root = new URL('../fixtures/pack-original/', import.meta.url);
const manifest = parsePackManifest(JSON.parse(readFileSync(new URL('pack.json', root), 'utf8')));
const disk = async (path: string) => new Uint8Array(readFileSync(new URL(path, root)));

afterEach(() => vi.unstubAllGlobals());

describe('asset keys', () => {
  it('accepts exactly the paths the manifest lists', () => {
    expect(checkAssetKey(manifest, 'assets/gfx/kid.png')).toBeNull();
    expect(checkAssetKey(manifest, 'assets/maps/level1.json')).toBeNull();
  });

  it.each([
    ['https://cdn.example.test/assets/gfx/kid.png', 'remote'],
    ['http://example.test/x.png', 'remote'],
    ['//cdn.example.test/assets/gfx/kid.png', 'remote'],
    ['data:image/png;base64,AAAA', 'remote'],
    ['blob:https://example.test/1', 'remote'],
    ['../assets/gfx/kid.png', 'traversal'],
    ['assets/../pack.json', 'traversal'],
    ['assets/gfx/./kid.png', 'traversal'],
    ['/assets/gfx/kid.png', 'traversal'],
    ['assets\\gfx\\kid.png', 'traversal'],
    ['assets/gfx/unknown.png', 'unknown'],
    ['assets/gfx/KID.png', 'unknown'],
    ['Assets/gfx/kid.png', 'not_allowed'],
    ['pack.json', 'not_allowed'],
    ['assets/gfx/run.js', 'not_allowed'],
    ['', 'not_allowed'],
  ])('refuses %s (%s)', (key, problem) => {
    expect(checkAssetKey(manifest, key)).toBe(problem);
  });
});

describe('manifest pack source', () => {
  it('reads and verifies a listed file', async () => {
    const source = manifestPackSource(manifest, disk);
    expect(source.id).toBe(manifest.contentPackId);
    expect((await source.read('assets/maps/level1.json')).byteLength).toBeGreaterThan(0);
  });

  it('never asks the reader for a refused key', async () => {
    const read = vi.fn(disk);
    const source = manifestPackSource(manifest, read);
    await expect(source.read('https://cdn.example.test/a.png')).rejects.toBeInstanceOf(AssetKeyError);
    await expect(source.read('../secret.json')).rejects.toMatchObject({ problem: 'traversal' });
    await expect(source.read('assets/gfx/KID.png')).rejects.toMatchObject({ problem: 'unknown' });
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses bytes that do not match the manifest', async () => {
    const source = manifestPackSource(manifest, async () => new Uint8Array([1, 2, 3]));
    await expect(source.read('assets/maps/level1.json')).rejects.toMatchObject({ code: 'size_mismatch' });
  });
});

describe('local asset reader', () => {
  const base = 'https://appassets.androidplatform.net/index.html';

  it('allows only same-origin paths', () => {
    expect(isLocalAssetUrl('/assets/level1-abc.json', base)).toBe(true);
    expect(isLocalAssetUrl('./assets/level1-abc.json', base)).toBe(true);
    expect(isLocalAssetUrl('assets/level1-abc.json', base)).toBe(true);
    for (const url of [
      'https://cdn.example.test/a.json',
      'https://appassets.androidplatform.net/a.json',
      '//cdn.example.test/a.json',
      'http:a.json',
      'data:application/json,{}',
      'blob:https://appassets.androidplatform.net/1',
      'javascript:alert(1)',
      '/assets/../../etc/passwd',
      '\\\\host\\share',
      '',
    ]) {
      expect(isLocalAssetUrl(url, base), url).toBe(false);
    }
  });

  it('makes no request for a refused URL', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(readLocalAsset('https://cdn.example.test/a.json')).rejects.toBeInstanceOf(LocalAssetError);
    await expect(readLocalAsset('//cdn.example.test/a.json')).rejects.toMatchObject({ code: 'not_local' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reads a local URL and reports a missing one', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('ok.json') ? new Response('{}') : new Response('', { status: 404 }))));
    expect([...(await readLocalAsset('/assets/ok.json'))]).toEqual([123, 125]);
    await expect(readLocalAsset('/assets/gone.json')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses to build a bundled source with a path the build did not emit', () => {
    expect(() => bundledPackSource(manifest, {})).toThrow(/no bundled URL/);
  });
});
