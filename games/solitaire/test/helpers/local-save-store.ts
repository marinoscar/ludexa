/**
 * Tests only: the SDK's `SaveStorePort` over `@ludexa/local-storage`, with the same
 * mapping as the shell's adapter (`apps/web/src/services/saveStore.ts`, #6): the game's
 * state and the SDK's meta (`gameVersion`, `activeMs`, `startedAt`) in one envelope,
 * `ConflictError` as `RevisionConflictError`. It lets the save and resume tests run on
 * the real IndexedDB store (fake-indexeddb) without importing the app.
 */
import { RevisionConflictError, type SaveStorePort, type StoredSave } from '@ludexa/game-sdk';
import { ConflictError, type GameSession, type LocalStore } from '@ludexa/local-storage';

interface Envelope {
  envelope: 1;
  game: unknown;
  meta: { gameVersion: string; activeMs: number; startedAt: number };
}

const epoch = (iso: string): number => Date.parse(iso) || 0;

export function toStoredSave(session: GameSession): StoredSave {
  const env = session.state as Envelope;
  return {
    id: session.id,
    profileId: session.profileId,
    gameId: session.gameId,
    gameVersion: env.meta.gameVersion,
    saveSchemaVersion: session.saveSchemaVersion,
    mode: session.mode,
    seed: session.seed,
    state: env.game,
    revision: session.revision,
    status: session.status === 'active' || session.status === 'finished' ? session.status : 'abandoned',
    activeMs: env.meta.activeMs,
    startedAt: env.meta.startedAt,
    updatedAt: epoch(session.updatedAt),
  };
}

export function wrap(save: Pick<StoredSave, 'state' | 'gameVersion' | 'activeMs' | 'startedAt'>): Envelope {
  return {
    envelope: 1,
    game: save.state,
    meta: { gameVersion: save.gameVersion, activeMs: save.activeMs, startedAt: save.startedAt },
  };
}

export interface LocalSaveStore extends SaveStorePort {
  /** Writes that went through `save` (for the "persist after every action" test). */
  readonly writes: StoredSave[];
}

export interface LocalSaveStoreOptions {
  /**
   * Do not pass `saveSchemaVersion` on a save (the shell adapter before local storage
   * could change it): a migrated save keeps its old label over a v3 payload.
   */
  readonly staleVersionLabel?: boolean;
}

export function localSaveStore(store: LocalStore, options: LocalSaveStoreOptions = {}): LocalSaveStore {
  const owners = new Map<string, string>();
  const writes: StoredSave[] = [];
  return {
    writes,
    async loadActive(profileId, gameId, mode) {
      const { sessions } = await store.listActiveSessions(profileId, gameId);
      const session = sessions.find((s) => s.mode === mode);
      if (!session) return null;
      owners.set(session.id, profileId);
      return toStoredSave(session);
    },
    async save(save, expectedRevision) {
      owners.set(save.id, save.profileId);
      const state = wrap(save);
      let saved: GameSession;
      if (expectedRevision === 0 || (expectedRevision === undefined && !(await store.getSession(save.profileId, save.id)))) {
        saved = await store.createSession({
          id: save.id,
          profileId: save.profileId,
          gameId: save.gameId,
          saveSchemaVersion: save.saveSchemaVersion,
          mode: save.mode,
          seed: save.seed,
          state,
        });
      } else {
        try {
          saved = await store.saveSession(save.profileId, save.id, {
            state,
            expectedRevision,
            saveSchemaVersion: options.staleVersionLabel ? undefined : save.saveSchemaVersion,
          });
        } catch (error) {
          if (error instanceof ConflictError) {
            throw new RevisionConflictError(save.id, expectedRevision ?? 0, error.currentRevision ?? 0);
          }
          throw error;
        }
      }
      const out = toStoredSave(saved);
      writes.push(out);
      return out;
    },
    async finish(sessionId, status) {
      const profileId = owners.get(sessionId);
      if (profileId === undefined) return;
      const session = await store.getSession(profileId, sessionId);
      if (!session || session.status !== 'active') return;
      await store.saveSession(profileId, sessionId, { state: session.state, status });
    },
    async recordResult(result) {
      owners.set(result.sessionId, result.profileId);
      const r = result.result as { outcome?: 'won' | 'lost'; moves?: number };
      const { created } = await store.recordResult({
        profileId: result.profileId,
        gameId: result.gameId,
        sessionId: result.sessionId,
        mode: result.mode,
        seed: result.seed,
        outcome: r.outcome ?? 'won',
        moves: r.moves,
        activeTimeMs: result.activeMs,
        data: { gameVersion: result.gameVersion, result: result.result as never },
        finishedAt: new Date(result.finishedAt).toISOString(),
      });
      return { recorded: created };
    },
  };
}
