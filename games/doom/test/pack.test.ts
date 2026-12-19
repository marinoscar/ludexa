import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { CollectionPackError } from '@ludexa/game-packs';
import { buildPack, doomPackType, nodePackTools, type PackSource } from '@ludexa/game-packs/node';
import { doomAvailability, NO_PACK, NO_WASM } from '../src/content/availability';
import { serverPackInstaller } from '../src/content/server-pack';
import { doomPackStore } from '../src/content/store';

const bytes = (s: string) => new TextEncoder().encode(s);
const iwad = () => new Uint8Array([0x49, 0x57, 0x41, 0x44, 0, 0, 0, 0, 12, 0, 0, 0]);

async function pack(files: Record<string, Uint8Array>) {
  const source: PackSource = { list: () => Object.keys(files).sort(), read: (p) => files[p]! };
  return buildPack(source, doomPackType, nodePackTools);
}

describe('the server’s DOOM-engine pack on a device', () => {
  it('installs a checked pack, reports it, replaces and removes it', async () => {
    const store = doomPackStore(new IDBFactory());
    const installer = serverPackInstaller(store);
    expect(await installer.installed()).toBeNull();
    const built = await pack({ 'freedoom1.wad': iwad(), 'freedoom2.wad': iwad() });
    await installer.install(built.zip, { sha256: 'a'.repeat(64), version: 1 });
    expect(await installer.installed()).toEqual({ sha256: 'a'.repeat(64) });
    expect((await store.read())?.manifest.games.map((g) => g.id).sort()).toEqual(['freedoom1', 'freedoom2']);
    await installer.remove();
    expect(await installer.installed()).toBeNull();
  });

  it('refuses an archive that is not a checked pack, and keeps the pack it had', async () => {
    const store = doomPackStore(new IDBFactory());
    const installer = serverPackInstaller(store);
    const good = await pack({ 'freedoom1.wad': iwad() });
    await installer.install(good.zip, { sha256: 'b'.repeat(64), version: 1 });
    await expect(installer.install(bytes('not a zip'), { sha256: 'c'.repeat(64), version: 2 })).rejects.toBeInstanceOf(CollectionPackError);
    expect(await installer.installed()).toEqual({ sha256: 'b'.repeat(64) });
  });

  it('the card says what is missing, and Ready offline only with a pack and WebAssembly', async () => {
    const built = await pack({ 'freedoom1.wad': iwad(), 'freedoom2.wad': iwad() });
    const store = doomPackStore(new IDBFactory());
    await serverPackInstaller(store).install(built.zip, { sha256: 'd'.repeat(64), version: 1 });
    const manifest = (await store.read())!.manifest;
    expect(await doomAvailability(async () => null, async () => true)).toEqual({ label: NO_PACK, ready: false });
    expect(await doomAvailability(async () => manifest, async () => false)).toEqual({ label: NO_WASM, ready: false, title: manifest.title });
    expect(await doomAvailability(async () => manifest, async () => true)).toEqual({ label: '2 games · Ready offline on this device', ready: true, title: manifest.title });
    expect(await doomAvailability(() => Promise.reject(new Error('no db')), async () => true)).toEqual({ label: NO_PACK, ready: false });
  });
});
