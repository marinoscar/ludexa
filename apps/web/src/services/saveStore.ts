import { RevisionConflictError, type GameResultRecord, type SaveStorePort, type StoredSave } from '@ludexa/game-sdk';
import { ConflictError, isStorageError, type GameResult, type GameSession, type LocalStore, type ResultOutcome } from '@ludexa/local-storage';

import { unwrapState, wrapState } from './envelope';

const OUTCOMES: readonly ResultOutcome[] = ['won', 'lost', 'abandoned'];

const epoch = (iso: string): number => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
};

const numberField = (value: unknown, key: string): number | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'number' && Number.isFinite(field) ? field : undefined;
};

/**
 * The outcome of an SDK result: its `outcome` field when it is `won`, `lost` or
 * `abandoned`. A game whose result has no outcome (a puzzle that can only be
 * completed) is recorded as `won`.
 */
export function outcomeOf(result: unknown): ResultOutcome {
  const outcome = typeof result === 'object' && result !== null ? (result as { outcome?: unknown }).outcome : undefined;
  return OUTCOMES.includes(outcome as ResultOutcome) ? (outcome as ResultOutcome) : 'won';
}

/**
 * A stored result as the SDK's `GameResultRecord` (the inverse of `recordResult` below):
 * the game's own result is `data.result`, the active time `activeTimeMs`. What a game's
 * results screen and statistics read (#24, #27).
 */
export function toResultRecord(stored: GameResult): GameResultRecord {
  const data = typeof stored.data === 'object' && stored.data !== null ? (stored.data as { gameVersion?: unknown; result?: unknown }) : {};
  return {
    id: stored.id,
    sessionId: stored.sessionId,
    profileId: stored.profileId,
    gameId: stored.gameId,
    gameVersion: typeof data.gameVersion === 'string' ? data.gameVersion : '',
    mode: stored.mode,
    seed: stored.seed,
    result: data.result ?? null,
    activeMs: stored.activeTimeMs ?? 0,
    finishedAt: epoch(stored.finishedAt),
  };
}

/** A local-storage session as the SDK's `StoredSave`. */
export function toStoredSave(session: GameSession): StoredSave {
  const { game, meta } = unwrapState(session.state, epoch(session.createdAt));
  return {
    id: session.id,
    profileId: session.profileId,
    gameId: session.gameId,
    gameVersion: meta.gameVersion,
    saveSchemaVersion: session.saveSchemaVersion,
    mode: session.mode,
    seed: session.seed,
    state: game,
    revision: session.revision,
    status: session.status === 'active' || session.status === 'finished' ? session.status : 'abandoned',
    activeMs: meta.activeMs,
    startedAt: meta.startedAt,
    updatedAt: epoch(session.updatedAt),
  };
}

/**
 * The SDK's `SaveStorePort` over `@ludexa/local-storage`.
 *
 * - `loadActive` is the newest active session of that profile, game and mode.
 * - `save` creates the session (expected revision 0, or none and absent) or
 *   saves it with `expectedRevision`; local storage's `ConflictError` becomes
 *   the SDK's `RevisionConflictError`.
 * - `finish` closes an active session (a no-op when `recordResult` already did).
 * - `recordResult` lets local storage pick the result's UUID and relies on its
 *   one-result-per-session rule, so a retry or a replay records nothing.
 */
export function createSaveStore(store: LocalStore): SaveStorePort {
  /** The profile of each session this adapter has seen (`finish` gets only an id). */
  const owners = new Map<string, string>();

  const conflict = (id: string, expected: number, error: unknown): RevisionConflictError | unknown => {
    if (error instanceof ConflictError) return new RevisionConflictError(id, expected, error.currentRevision);
    return error;
  };

  return {
    async loadActive(profileId, gameId, mode) {
      const { sessions } = await store.listActiveSessions(profileId, gameId);
      const session = sessions.find((s) => s.mode === mode);
      if (!session) return null;
      owners.set(session.id, profileId);
      return toStoredSave(session);
    },

    async save(save, expectedRevision) {
      owners.set(save.id, save.profileId);
      const state = wrapState(save.state, { gameVersion: save.gameVersion, activeMs: save.activeMs, startedAt: save.startedAt });
      let create = expectedRevision === 0;
      if (expectedRevision === undefined) create = (await store.getSession(save.profileId, save.id)) === undefined;
      if (create) {
        try {
          const session = await store.createSession({
            id: save.id,
            profileId: save.profileId,
            gameId: save.gameId,
            saveSchemaVersion: save.saveSchemaVersion,
            mode: save.mode,
            seed: save.seed,
            state,
          });
          return toStoredSave(session);
        } catch (error) {
          if (isStorageError(error, 'conflict')) {
            const existing = await store.getSession(save.profileId, save.id);
            throw new RevisionConflictError(save.id, 0, existing?.revision ?? 0);
          }
          throw error;
        }
      }
      try {
        const session = await store.saveSession(save.profileId, save.id, { state, expectedRevision, saveSchemaVersion: save.saveSchemaVersion });
        return toStoredSave(session);
      } catch (error) {
        throw conflict(save.id, expectedRevision ?? 0, error);
      }
    },

    async finish(sessionId, status) {
      const profileId = owners.get(sessionId);
      if (profileId === undefined) return;
      const session = await store.getSession(profileId, sessionId);
      if (!session || session.status !== 'active') return;
      await store.saveSession(profileId, sessionId, { state: session.state, status });
    },

    async recordResult(result: GameResultRecord) {
      owners.set(result.sessionId, result.profileId);
      const { created } = await store.recordResult({
        profileId: result.profileId,
        gameId: result.gameId,
        sessionId: result.sessionId,
        mode: result.mode,
        seed: result.seed,
        outcome: outcomeOf(result.result),
        score: numberField(result.result, 'score'),
        moves: numberField(result.result, 'moves'),
        activeTimeMs: result.activeMs,
        data: { gameVersion: result.gameVersion, result: result.result as never },
        finishedAt: new Date(result.finishedAt).toISOString(),
      });
      return { recorded: created };
    },
  };
}
