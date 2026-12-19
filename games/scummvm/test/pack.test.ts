import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { CollectionPackError } from '@ludexa/game-packs';
import { buildPack, nodePackTools, scummvmPackType, type PackSource } from '@ludexa/game-packs/node';
import { NO_PACK, NO_WASM, scummvmAvailability } from '../src/content/availability';
import { serverPackInstaller } from '../src/content/server-pack';
import { scummvmPackStore } from '../src/content/store';

// Invented bytes under the games' file names, never a real game's files.
const bytes = (s: string) => new TextEncoder().encode(s);

async function pack(files: Record<string, Uint8Array>) {
  const source: PackSource = { list: () => Object.keys(files).sort(), read: (p) => files[p]! };
  return buildPack(source, scummvmPackType, nodePackTools);
}

const two = () => ({ 'lure/Disk1.vga': bytes('vga'), 'sky/sky.dnr': bytes('dnr'), 'sky/sky.dsk': bytes('dsk') });

describe('the server’s ScummVM pack on a device', () => {
  it('installs a checked pack, reports it, replaces and removes it', async () => {
    const store = scummvmPackStore(new IDBFactory());
    const installer = serverPackInstaller(store);
    expect(await installer.installed()).toBeNull();
    const built = await pack(two());
    await installer.install(built.zip, { sha256: 'a'.repeat(64), version: 1 });
    expect(await installer.installed()).toEqual({ sha256: 'a'.repeat(64) });
    expect((await store.read())?.manifest.games.map((g) => g.id)).toEqual(['lure', 'sky']);
    await installer.remove();
    expect(await installer.installed()).toBeNull();
  });

  it('refuses an archive that is not a checked pack, and keeps the pack it had', async () => {
    const store = scummvmPackStore(new IDBFactory());
    const installer = serverPackInstaller(store);
    const good = await pack({ 'lure/Disk1.vga': bytes('vga') });
    await installer.install(good.zip, { sha256: 'b'.repeat(64), version: 1 });
    await expect(installer.install(bytes('not a zip'), { sha256: 'c'.repeat(64), version: 2 })).rejects.toBeInstanceOf(CollectionPackError);
    expect(await installer.installed()).toEqual({ sha256: 'b'.repeat(64) });
  });

  it('the card says what is missing, and Ready offline only with a pack and WebAssembly', async () => {
    const built = await pack(two());
    const store = scummvmPackStore(new IDBFactory());
    await serverPackInstaller(store).install(built.zip, { sha256: 'd'.repeat(64), version: 1 });
    const manifest = (await store.read())!.manifest;
    expect(await scummvmAvailability(async () => null, async () => true)).toEqual({ label: NO_PACK, ready: false });
    expect(await scummvmAvailability(async () => manifest, async () => false)).toEqual({ label: NO_WASM, ready: false, title: manifest.title });
    expect(await scummvmAvailability(async () => manifest, async () => true)).toEqual({ label: '2 adventures · Ready offline on this device', ready: true, title: manifest.title });
    const one = { ...manifest, games: [manifest.games[0]!] };
    expect(await scummvmAvailability(async () => one, async () => true)).toEqual({ label: 'Lure of the Temptress · Ready offline on this device', ready: true, title: manifest.title });
    expect(await scummvmAvailability(() => Promise.reject(new Error('no db')), async () => true)).toEqual({ label: NO_PACK, ready: false });
  });
});
