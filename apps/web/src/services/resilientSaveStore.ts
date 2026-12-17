import { RevisionConflictError, type GameResultRecord, type SaveStorePort, type StoredSave } from '@ludexa/game-sdk';

export interface ResilientSaveStore extends SaveStorePort {
  /** True once a storage failure moved this session to memory. */
  readonly degraded: boolean;
}

/**
 * Keeps a game playable when the device's storage fails (quota, a blocked
 * database, private browsing that refuses IndexedDB).
 *
 * Every call goes to `primary`. The first failure that is not a revision
 * conflict moves the rest of this session to memory: the save is kept here,
 * revisions keep counting, a result is accepted once, and `onDegraded` is
 * called once so the page can show a quiet "can't be saved" notice. Play is
 * never interrupted. The next session (a new play page) tries the device's
 * storage again, so a passing failure recovers by itself.
 */
export function createResilientSaveStore(primary: SaveStorePort, onDegraded: (error: unknown) => void): ResilientSaveStore {
  let degraded = false;
  const saves = new Map<string, StoredSave>();
  const recordedSessions = new Set<string>();

  const degrade = (error: unknown): void => {
    if (degraded) return;
    degraded = true;
    onDegraded(error);
  };

  const memorySave = (save: StoredSave, expectedRevision?: number): StoredSave => {
    const previous = saves.get(save.id)?.revision ?? (expectedRevision ?? 0);
    const stored = { ...save, revision: previous + 1 };
    saves.set(save.id, stored);
    return stored;
  };

  return {
    get degraded() {
      return degraded;
    },

    async loadActive(profileId, gameId, mode) {
      if (!degraded) {
        try {
          return await primary.loadActive(profileId, gameId, mode);
        } catch (error) {
          degrade(error);
        }
      }
      const found = [...saves.values()].filter((s) => s.profileId === profileId && s.gameId === gameId && s.mode === mode && s.status === 'active');
      return found.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
    },

    async save(save, expectedRevision) {
      if (!degraded) {
        try {
          return await primary.save(save, expectedRevision);
        } catch (error) {
          if (error instanceof RevisionConflictError) throw error;
          degrade(error);
        }
      }
      return memorySave(save, expectedRevision);
    },

    async finish(sessionId, status) {
      const kept = saves.get(sessionId);
      if (kept) saves.set(sessionId, { ...kept, status });
      if (degraded) return;
      try {
        await primary.finish(sessionId, status);
      } catch (error) {
        degrade(error);
      }
    },

    async recordResult(result: GameResultRecord) {
      if (!degraded) {
        try {
          const outcome = await primary.recordResult(result);
          recordedSessions.add(result.sessionId);
          return outcome;
        } catch (error) {
          degrade(error);
        }
      }
      if (recordedSessions.has(result.sessionId)) return { recorded: false };
      recordedSessions.add(result.sessionId);
      return { recorded: true };
    },
  };
}
