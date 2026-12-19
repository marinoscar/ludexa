/**
 * The game's side of the server's DOOM-engine pack (#170, E04). The shell downloads the
 * pack and checks its sha256; this checks the archive again on the device (every file
 * listed and hashed, nothing extra, safe names) and stores it, replacing any pack there.
 */
import type { GamePackInstaller } from '@ludexa/game-sdk';
import { validateDoomPack, webCryptoSha256 } from '@ludexa/game-packs';

import { sharedDoomPackStore, type DoomPackStore } from './store';

export function serverPackInstaller(store: DoomPackStore = sharedDoomPackStore()): GamePackInstaller {
  return {
    async installed() {
      const pack = await store.read().catch(() => null);
      return pack ? { sha256: pack.sha256 } : null;
    },
    async install(archive, info) {
      const manifest = await validateDoomPack(archive, webCryptoSha256);
      await store.save({ manifest, archive, sha256: info.sha256 });
    },
    async remove() {
      await store.remove();
    },
  };
}
