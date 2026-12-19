/**
 * The game's side of the server's DOS games pack (#172, E04). The shell downloads the
 * pack and checks its sha256; this checks the archive again on the device (every file
 * listed and hashed, nothing extra, safe names) and stores it, replacing any pack there.
 */
import type { GamePackInstaller } from '@ludexa/game-sdk';
import { validateDosPack, webCryptoSha256 } from '@ludexa/game-packs';

import { sharedDosPackStore, type DosPackStore } from './store';

export function serverPackInstaller(store: DosPackStore = sharedDosPackStore()): GamePackInstaller {
  return {
    async installed() {
      const pack = await store.read().catch(() => null);
      return pack ? { sha256: pack.sha256 } : null;
    },
    async install(archive, info) {
      const manifest = await validateDosPack(archive, webCryptoSha256);
      await store.save({ manifest, archive, sha256: info.sha256 });
    },
    async remove() {
      await store.remove();
    },
  };
}
