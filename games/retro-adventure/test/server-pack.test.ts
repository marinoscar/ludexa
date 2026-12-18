// E04 (#164): the game's side of a server pack. The archive is built here from the
// cleared fixture (zip-builder), never from anyone's game files.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { validatePackArchive } from '../src/content/import';
import { personalPackStore } from '../src/content/personal-store';
import { serverPackInstaller } from '../src/content/server-pack';
import { adventureModule } from '../src/index';
import { packZip, personalFixture, sha256Hex } from './zip-builder';

const noWorker = { startWorker: () => null, roomFor: async () => true };

function archive() {
  const { manifest, files } = personalFixture();
  const bytes = packZip(manifest, files);
  return { bytes, sha256: sha256Hex(bytes) };
}

describe('server pack installer (#164)', () => {
  it('installs a server pack, reports its sha256 and removes it', async () => {
    const store = personalPackStore(new IDBFactory());
    const installer = serverPackInstaller(store, noWorker);
    expect(await installer.installed()).toBeNull();
    const { bytes, sha256 } = archive();
    await installer.install(bytes, { sha256, version: 1 });
    expect(await installer.installed()).toEqual({ sha256 });
    expect((await store.manifest())?.contentPackId).toBe('fixture-personal');
    expect(await store.origin()).toEqual({ source: 'server', sha256 });
    await installer.remove();
    expect(await store.manifest()).toBeNull();
    expect(await installer.installed()).toBeNull();
  });

  it('replaces an own import, and never reports or removes an own import as a server pack', async () => {
    const store = personalPackStore(new IDBFactory());
    const { manifest, files } = personalFixture();
    const pack = await validatePackArchive(packZip(manifest, files));
    await store.save(pack.manifest, pack.files);
    const installer = serverPackInstaller(store, noWorker);
    expect(await store.origin()).toEqual({ source: 'import' });
    expect(await installer.installed()).toBeNull();
    await installer.remove();
    expect(await store.manifest()).not.toBeNull();
    const { bytes, sha256 } = archive();
    await installer.install(bytes, { sha256, version: 2 });
    expect(await installer.installed()).toEqual({ sha256 });
  });

  it('refuses an archive it cannot use and keeps the pack it had', async () => {
    const store = personalPackStore(new IDBFactory());
    const installer = serverPackInstaller(store, noWorker);
    const good = archive();
    await installer.install(good.bytes, { sha256: good.sha256, version: 1 });
    await expect(
      installer.install(new Uint8Array([1, 2, 3, 4]), {
        sha256: 'x'.repeat(64),
        version: 2,
      }),
    ).rejects.toThrow();
    expect(await installer.installed()).toEqual({ sha256: good.sha256 });
  });

  it('the module declares the retro-adventure pack type', async () => {
    expect(adventureModule.packs?.typeId).toBe('retro-adventure');
    expect(typeof adventureModule.packs?.load).toBe('function');
  });
});
