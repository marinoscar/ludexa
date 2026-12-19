import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { DosPackError } from '@ludexa/game-packs';
import { dosAvailability, NO_PACK, NO_WASM } from '../src/content/availability';
import { serverPackInstaller } from '../src/content/server-pack';
import { dosPackStore } from '../src/content/store';
import { buildPack, dosGamesPackType, nodePackTools, type PackSource } from '@ludexa/game-packs/node';

const bytes = (s: string) => new TextEncoder().encode(s);

async function pack(files: Record<string, string>) {
  const source: PackSource = { list: () => Object.keys(files).sort(), read: (p) => bytes(files[p]!) };
  return buildPack(source, dosGamesPackType, nodePackTools);
}

describe('the server’s DOS games pack on a device', () => {
  it('installs a checked pack, reports it, replaces and removes it', async () => {
    const store = dosPackStore(new IDBFactory());
    const installer = serverPackInstaller(store);
    expect(await installer.installed()).toBeNull();
    const built = await pack({ 'TOWER/TOWER.EXE': 'MZ', 'MAZE/MAZE.COM': 'x' });
    await installer.install(built.zip, { sha256: 'a'.repeat(64), version: 1 });
    expect(await installer.installed()).toEqual({ sha256: 'a'.repeat(64) });
    expect((await store.read())?.manifest.games.map((g) => g.id).sort()).toEqual(['maze', 'tower']);
    await installer.remove();
    expect(await installer.installed()).toBeNull();
  });

  it('refuses an archive that is not a checked DOS pack, and keeps the pack it had', async () => {
    const store = dosPackStore(new IDBFactory());
    const installer = serverPackInstaller(store);
    const good = await pack({ 'TOWER/TOWER.EXE': 'MZ' });
    await installer.install(good.zip, { sha256: 'b'.repeat(64), version: 1 });
    await expect(installer.install(bytes('not a zip'), { sha256: 'c'.repeat(64), version: 2 })).rejects.toBeInstanceOf(DosPackError);
    expect(await installer.installed()).toEqual({ sha256: 'b'.repeat(64) });
  });

  it('the card says what is missing, and Ready offline only with a pack and WebAssembly', async () => {
    const built = await pack({ 'TOWER/TOWER.EXE': 'MZ', 'MAZE/MAZE.COM': 'x' });
    const store = dosPackStore(new IDBFactory());
    await serverPackInstaller(store).install(built.zip, { sha256: 'd'.repeat(64), version: 1 });
    const manifest = (await store.read())!.manifest;
    expect(await dosAvailability(async () => null, async () => true)).toEqual({ label: NO_PACK, ready: false });
    expect(await dosAvailability(async () => manifest, async () => false)).toEqual({ label: NO_WASM, ready: false });
    expect(await dosAvailability(async () => manifest, async () => true)).toEqual({ label: '2 games · Ready offline on this device', ready: true });
    expect(await dosAvailability(() => Promise.reject(new Error('no db')), async () => true)).toEqual({ label: NO_PACK, ready: false });
  });
});
