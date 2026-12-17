import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadLegacyLibraries, resetLegacyLibrariesForTest } from '../src/runtime/legacy';

const urls = { phaser: '/assets/phaser.js', runtime: '/assets/runtime.js' };
const factory = { upstream: 'x', patches: [], create: () => ({}) };

afterEach(() => resetLegacyLibrariesForTest());

describe('loadLegacyLibraries', () => {
  it('loads Phaser, then the factory, once', async () => {
    const scope: Record<string, unknown> = {};
    const loader = vi.fn(async (url: string) => {
      if (url === urls.phaser) scope.Phaser = { VERSION: '2.6.2' };
      else scope.LudexaRetroLegacy = factory;
    });
    const a = await loadLegacyLibraries(loader, scope, urls);
    const b = await loadLegacyLibraries(loader, scope, urls);
    expect(a).toBe(b);
    expect(loader.mock.calls.map((c) => c[0])).toEqual([urls.phaser, urls.runtime]);
    expect(a.factory).toBe(factory);
  });

  it('refuses another Phaser version and can try again later', async () => {
    const scope: Record<string, unknown> = { Phaser: { VERSION: '3.0.0' }, LudexaRetroLegacy: factory };
    await expect(loadLegacyLibraries(vi.fn(), scope, urls)).rejects.toThrow('expected Phaser 2.6.2, found 3.0.0');
    scope.Phaser = { VERSION: '2.6.2' };
    await expect(loadLegacyLibraries(vi.fn(), scope, urls)).resolves.toMatchObject({ factory });
  });

  it('fails when a script does not load', async () => {
    const loader = vi.fn(async () => Promise.reject(new Error('offline')));
    await expect(loadLegacyLibraries(loader, {}, urls)).rejects.toThrow('offline');
  });
});
