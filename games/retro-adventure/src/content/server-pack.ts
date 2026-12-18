/**
 * The game's side of a server game pack (E04, #164). The shell downloads the pack the
 * server built for this game type and checks its sha256; this installer validates the
 * archive the same way an own import is validated (off the main thread, data only) and
 * stores it in the game's own database, replacing any pack there. A server pack is
 * recorded with its sha256 so the shell can tell when the server's pack changed; an own
 * import is never reported as a server pack, and `remove` never deletes an own import.
 */
import type { GamePackInstaller } from '@ludexa/game-sdk';

import { importPackFile, type ImportOptions } from './import-pack';
import { sharedPersonalStore } from './personal';
import type { PersonalPackStore } from './personal-store';

export function serverPackInstaller(store: PersonalPackStore = sharedPersonalStore(), options: Omit<ImportOptions, 'store' | 'origin'> = {}): GamePackInstaller {
  return {
    async installed() {
      const origin = await store.origin().catch(() => null);
      return origin?.source === 'server' ? { sha256: origin.sha256 } : null;
    },
    async install(archive, info) {
      const blob = new Blob([archive.slice().buffer as ArrayBuffer], {
        type: 'application/zip',
      });
      await importPackFile(blob, {
        ...options,
        store,
        origin: { source: 'server', sha256: info.sha256 },
      });
    },
    async remove() {
      const origin = await store.origin().catch(() => null);
      if (origin?.source === 'server') await store.remove();
    },
  };
}
