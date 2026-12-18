import type { Clock, WallClock } from './clock';
import { ActiveClock, systemClock, systemWallClock } from './clock';
import type { GameEngine, GameEvent } from './engine';
import { InvalidStateError, isRefused } from './engine';
import type { GameManifest } from './manifest';
import type { GameResultRecord, SaveStorePort, StoredSave } from './ports';
import { resultIdFor } from './ports';
import { createRng, randomSeed } from './rng';

export type SessionStatus = 'idle' | 'playing' | 'paused' | 'finished' | 'abandoned';

/**
 * Whether the latest state is on the device: `saved` (the store confirmed it),
 * `pending` (a change is waiting for its write) or `failed` (the last write
 * failed and the change is still pending; the next change or `save()` retries).
 */
export type PersistStatus = 'saved' | 'pending' | 'failed';

/** What the controller exposes to subscribers. */
export interface SessionSnapshot<State, Result> {
  readonly status: SessionStatus;
  /** Null before `start`. */
  readonly state: State | null;
  readonly sessionId: string | null;
  readonly seed: number | null;
  readonly mode: string;
  /** The last revision the store confirmed (0 before the first save). */
  readonly revision: number;
  readonly saveStatus: PersistStatus;
  readonly activeMs: number;
  readonly background: boolean;
  readonly result: Result | null;
}

/** Events for the shell (analytics stay local; nothing leaves the device). */
export type SessionEvent<Result = unknown> =
  | { readonly type: 'started'; readonly sessionId: string; readonly resumed: boolean }
  | { readonly type: 'save-discarded'; readonly sessionId: string; readonly reason: string }
  | { readonly type: 'game'; readonly event: GameEvent }
  | { readonly type: 'persist-failed'; readonly error: unknown }
  | { readonly type: 'finished'; readonly result: Result; readonly recorded: boolean }
  | { readonly type: 'abandoned'; readonly sessionId: string };

export type DispatchResult =
  | { readonly ok: true; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: string };

export interface StartResult {
  readonly sessionId: string;
  readonly resumed: boolean;
  /** True when an active save was invalid and was set aside (marked abandoned). */
  readonly discardedInvalidSave: boolean;
}

export interface GameControllerOptions<State, Action, Options, Result> {
  readonly manifest: GameManifest;
  readonly engine: GameEngine<State, Action, Options, Result>;
  readonly store: SaveStorePort;
  readonly profileId: string;
  readonly mode: string;
  readonly options: Options;
  /** Monotonic clock for active time (fake in tests). */
  readonly clock?: Clock;
  /** Epoch clock for `startedAt`, `updatedAt` and `finishedAt`. */
  readonly wallClock?: WallClock;
  /** Session id factory; defaults to `crypto.randomUUID()`. */
  readonly newSessionId?: () => string;
  readonly onEvent?: (event: SessionEvent<Result>) => void;
}

export interface GameController<State, Action, Result> {
  /** Resume the profile's active save of this game and mode, or start a new game. */
  start(options?: { readonly seed?: number }): Promise<StartResult>;
  /**
   * Apply an action now (the state and subscribers update synchronously), then
   * persist. The returned promise settles once the save that contains this
   * action is written (or failed; a later save retries).
   */
  dispatch(action: Action): Promise<DispatchResult>;
  getState(): State | null;
  getSnapshot(): SessionSnapshot<State, Result>;
  /** Returns an unsubscribe function. */
  subscribe(listener: (snapshot: SessionSnapshot<State, Result>) => void): () => void;
  pause(): void;
  resume(): void;
  /** The app went to the background (tab hidden, Android onPause). */
  background(): void;
  foreground(): void;
  /**
   * Record the result and close the session. Requires a finished state; called
   * automatically when an action finishes the game. Records exactly once.
   */
  finish(): Promise<{ recorded: boolean }>;
  /**
   * Close the session. With `result` (a played attempt ended without finishing it, for
   * example a new game or a restart counted as a loss), record it first, exactly once
   * (the store's one-result-per-session rule); without it, record nothing.
   */
  abandon(options?: { readonly result?: Result | null }): Promise<{ recorded: boolean }>;
  /** Wait until every pending save is written. */
  flush(): Promise<void>;
  /**
   * Write the latest state now if it is not on the device yet (a retry after a failed
   * write, or a game's own "Save and exit"), and say whether it is saved.
   */
  save(): Promise<boolean>;
  activeMs(): number;
}

function defaultSessionId(): string {
  return globalThis.crypto.randomUUID();
}

/** The framework-free runtime of one game session. */
export function createGameController<State, Action, Options, Result>(
  config: GameControllerOptions<State, Action, Options, Result>,
): GameController<State, Action, Result> {
  const { manifest, engine, store, profileId, mode } = config;
  const clock = config.clock ?? systemClock;
  const wallClock = config.wallClock ?? systemWallClock;
  const newSessionId = config.newSessionId ?? defaultSessionId;
  const emit = (event: SessionEvent<Result>): void => config.onEvent?.(event);

  if (!manifest.modes.some((m) => m.id === mode)) {
    throw new Error(`Game ${manifest.id} has no mode ${mode}`);
  }

  let status: SessionStatus = 'idle';
  let state: State | null = null;
  let sessionId: string | null = null;
  let seed: number | null = null;
  let startedAt = 0;
  let revision = 0;
  let isBackground = false;
  let result: Result | null = null;
  let active = new ActiveClock(clock);
  /** Bumped on every change worth saving; `persistedVersion` trails it. */
  let version = 0;
  let persistedVersion = 0;
  let chain: Promise<void> = Promise.resolve();
  let finishing: Promise<{ recorded: boolean }> | null = null;
  const listeners = new Set<(snapshot: SessionSnapshot<State, Result>) => void>();

  const snapshot = (): SessionSnapshot<State, Result> => ({
    status,
    state,
    sessionId,
    seed,
    mode,
    revision,
    saveStatus: persistedVersion >= version ? 'saved' : persistFailed ? 'failed' : 'pending',
    activeMs: active.elapsedMs(),
    background: isBackground,
    result,
  });
  const notify = (): void => {
    const snap = snapshot();
    for (const listener of listeners) listener(snap);
  };

  const buildSave = (): StoredSave => ({
    id: sessionId as string,
    profileId,
    gameId: manifest.id,
    gameVersion: manifest.version,
    saveSchemaVersion: manifest.saveSchemaVersion,
    mode,
    seed: seed as number,
    state: engine.serialize(state as State),
    revision,
    status: 'active',
    activeMs: active.elapsedMs(),
    startedAt,
    updatedAt: wallClock.nowEpochMs(),
  });

  /**
   * Queue a save of the latest state. Saves run one at a time; a save that
   * finds nothing new is skipped, so rapid dispatches coalesce and never
   * interleave. A failed save leaves the change pending for the next one.
   */
  const persist = (): Promise<void> => {
    const link = chain.then(async () => {
      if (persistedVersion >= version || sessionId === null || state === null) return;
      const target = version;
      try {
        const saved = await store.save(buildSave(), revision);
        revision = saved.revision;
        persistedVersion = target;
        persistFailed = false;
        notify();
      } catch (error) {
        persistFailed = true;
        notify();
        emit({ type: 'persist-failed', error });
        throw error;
      }
    });
    chain = link.catch(() => undefined);
    return link;
  };

  const markDirty = (): void => {
    version += 1;
  };
  let persistFailed = false;

  const requireStarted = (): void => {
    if (sessionId === null || state === null) throw new Error('The session has not started');
  };

  const doFinish = async (): Promise<{ recorded: boolean }> => {
    requireStarted();
    const finalState = state as State;
    if (!engine.isFinished(finalState)) throw new Error('The game is not finished; use abandon()');
    const gameResult = engine.getResult(finalState);
    if (gameResult === null) throw new InvalidStateError('A finished game has no result', manifest.id);
    active.stop();
    markDirty();
    await persist();
    const record: GameResultRecord<Result> = {
      id: resultIdFor(sessionId as string),
      sessionId: sessionId as string,
      profileId,
      gameId: manifest.id,
      gameVersion: manifest.version,
      mode,
      seed: seed as number,
      result: gameResult,
      activeMs: active.elapsedMs(),
      finishedAt: wallClock.nowEpochMs(),
    };
    const { recorded } = await store.recordResult(record);
    await store.finish(sessionId as string, 'finished');
    status = 'finished';
    result = gameResult;
    notify();
    emit({ type: 'finished', result: gameResult, recorded });
    return { recorded };
  };

  const finish = (): Promise<{ recorded: boolean }> => {
    if (finishing === null) {
      finishing = doFinish();
      finishing.catch(() => {
        finishing = null; // allow a retry after a failure
      });
    }
    return finishing;
  };

  const beginNew = async (requestedSeed: number | undefined): Promise<void> => {
    seed = requestedSeed === undefined ? randomSeed() : requestedSeed >>> 0;
    state = engine.create(config.options, createRng(seed));
    if (!engine.validate(state)) throw new InvalidStateError('create() returned an invalid state', manifest.id);
    sessionId = newSessionId();
    startedAt = wallClock.nowEpochMs();
    revision = 0;
    active = new ActiveClock(clock);
    markDirty();
    await persist();
  };

  return {
    async start(options) {
      if (status !== 'idle') throw new Error('The session has already started');
      let resumed = false;
      let discardedInvalidSave = false;
      const existing = await store.loadActive(profileId, manifest.id, mode);
      if (existing) {
        try {
          state = engine.deserialize(existing.state, existing.saveSchemaVersion);
          if (!engine.validate(state)) throw new InvalidStateError('Invalid state', manifest.id);
          sessionId = existing.id;
          seed = existing.seed;
          startedAt = existing.startedAt;
          revision = existing.revision;
          active = new ActiveClock(clock, existing.activeMs);
          if (existing.activeMs > 0) active.start();
          resumed = true;
          // A save written in an older schema is rewritten in the current one.
          if (existing.saveSchemaVersion !== manifest.saveSchemaVersion) {
            markDirty();
            await persist();
          }
        } catch (error) {
          if (!(error instanceof InvalidStateError)) throw error;
          state = null;
          await store.finish(existing.id, 'abandoned');
          emit({ type: 'save-discarded', sessionId: existing.id, reason: error.message });
          discardedInvalidSave = true;
        }
      }
      if (!resumed) await beginNew(options?.seed);
      status = 'playing';
      active.setForeground(!isBackground);
      emit({ type: 'started', sessionId: sessionId as string, resumed });
      notify();
      // Recovery: a save whose game was over but whose result was not closed.
      if (resumed && engine.isFinished(state as State)) await finish();
      return { sessionId: sessionId as string, resumed, discardedInvalidSave };
    },

    async dispatch(action) {
      if (status === 'idle') return { ok: false, error: 'not_started' };
      if (status === 'finished' || status === 'abandoned' || finishing !== null) {
        return { ok: false, error: 'game_over' };
      }
      if (status === 'paused') return { ok: false, error: 'paused' };
      const outcome = engine.reduce(state as State, action);
      if (isRefused(outcome)) return { ok: false, error: outcome.error };
      state = outcome.state;
      active.start();
      markDirty();
      notify();
      const events = outcome.events ?? [];
      for (const event of events) emit({ type: 'game', event });
      const saved = persist();
      if (engine.isFinished(state)) {
        // A failure is reported through `persist-failed`; `finish()` can be retried.
        await finish().catch(() => undefined);
      } else {
        await saved.catch(() => undefined);
      }
      return { ok: true, events };
    },

    getState: () => state,
    getSnapshot: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    pause() {
      if (status !== 'playing') return;
      status = 'paused';
      active.setPaused(true);
      markDirty();
      void persist().catch(() => undefined);
      notify();
    },
    resume() {
      if (status !== 'paused') return;
      status = 'playing';
      active.setPaused(false);
      notify();
    },
    background() {
      if (isBackground) return;
      isBackground = true;
      active.setForeground(false);
      if (status === 'playing' || status === 'paused') {
        markDirty();
        void persist().catch(() => undefined);
      }
      notify();
    },
    foreground() {
      if (!isBackground) return;
      isBackground = false;
      active.setForeground(true);
      notify();
    },

    finish,

    async abandon(options) {
      requireStarted();
      if (status === 'finished' || status === 'abandoned') return { recorded: false };
      active.stop();
      markDirty();
      await persist().catch(() => undefined);
      let recorded = false;
      const abandonedResult = options?.result ?? null;
      if (abandonedResult !== null) {
        ({ recorded } = await store.recordResult({
          id: resultIdFor(sessionId as string),
          sessionId: sessionId as string,
          profileId,
          gameId: manifest.id,
          gameVersion: manifest.version,
          mode,
          seed: seed as number,
          result: abandonedResult,
          activeMs: active.elapsedMs(),
          finishedAt: wallClock.nowEpochMs(),
        }));
      }
      await store.finish(sessionId as string, 'abandoned');
      status = 'abandoned';
      result = abandonedResult;
      notify();
      emit({ type: 'abandoned', sessionId: sessionId as string });
      return { recorded };
    },

    flush: () => chain,
    async save() {
      if (sessionId === null || state === null) return false;
      await persist().catch(() => undefined);
      return persistedVersion >= version;
    },
    activeMs: () => active.elapsedMs(),
  };
}
