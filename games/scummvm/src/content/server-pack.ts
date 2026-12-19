/**
 * The game's side of the server's ScummVM pack (#171, E04). The shell downloads the
 * pack and checks its sha256; this checks the archive again on the device (every file
 * listed and hashed, nothing extra, safe names) and stores it, replacing any pack there.
 */
import type { GamePackInstaller } from '@ludexa/game-sdk';
import { validateScummvmPack, webCryptoSha256 } from '@ludexa/game-packs';

import { sharedScummvmPackStore, type ScummvmPackStore } from './store';

export function serverPackInstaller(store: ScummvmPackStore = sharedScummvmPackStore()): GamePackInstaller {
  return {
    async installed() {
      const pack = await store.read().catch(() => null);
      return pack ? { sha256: pack.sha256 } : null;
    },
    async install(archive, info) {
      const manifest = await validateScummvmPack(archive, webCryptoSha256);
      await store.save({ manifest, archive, sha256: info.sha256 });
    },
    async remove() {
      await store.remove();
    },
  };
}
