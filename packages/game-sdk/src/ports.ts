/**
 * The ports the SDK needs from the app. The app adapts its local storage
 * (`@ludexa/local-storage`) and its settings to them; the SDK never imports a
 * storage, network or platform package.
 */

export type SaveStatus = 'active' | 'finished' | 'abandoned';

/** One game session's save. `id` is the session id (a UUID). */
export interface StoredSave {
  readonly id: string;
  readonly profileId: string;
  readonly gameId: string;
  /** The game module version that wrote it. */
  readonly gameVersion: string;
  /** The manifest's `saveSchemaVersion` that `state` is written in. */
  readonly saveSchemaVersion: number;
  readonly mode: string;
  readonly seed: number;
  /** `engine.serialize(state)`: JSON-safe. */
  readonly state: unknown;
  /** Bumped by the store on every save; starts at 1. */
  readonly revision: number;
  readonly status: SaveStatus;
  /** Active play time in milliseconds. */
  readonly activeMs: number;
  /** Epoch milliseconds. */
  readonly startedAt: number;
  readonly updatedAt: number;
}

/** A finished game's result. `id` is derived from the session id (`resultIdFor`). */
export interface GameResultRecord<Result = unknown> {
  readonly id: string;
  readonly sessionId: string;
  readonly profileId: string;
  readonly gameId: string;
  readonly gameVersion: string;
  readonly mode: string;
  readonly seed: number;
  readonly result: Result;
  readonly activeMs: number;
  readonly finishedAt: number;
}

/** Thrown by `SaveStorePort.save` when `expectedRevision` does not match. */
export class RevisionConflictError extends Error {
  readonly code = 'revision_conflict' as const;
  constructor(
    readonly sessionId: string,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`Save ${sessionId}: expected revision ${expected}, found ${actual}`);
    this.name = 'RevisionConflictError';
  }
}

export interface SaveStorePort {
  /** The profile's active save of this game and mode, or null. */
  loadActive(profileId: string, gameId: string, mode: string): Promise<StoredSave | null>;
  /**
   * Write a save and return it with its new revision (previous revision + 1,
   * or 1 for a new save; the `revision` field passed in is ignored).
   * With `expectedRevision`, the stored revision must equal it (0 = no save
   * with this id exists yet), else it throws `RevisionConflictError`.
   */
  save(save: StoredSave, expectedRevision?: number): Promise<StoredSave>;
  /** Mark a session finished or abandoned; it is then no longer active. */
  finish(sessionId: string, status: 'finished' | 'abandoned'): Promise<void>;
  /**
   * Record a result. Idempotent: a second record with the same `id` or the same
   * `sessionId` stores nothing and returns `{ recorded: false }`.
   */
  recordResult(result: GameResultRecord): Promise<{ recorded: boolean }>;
}

/** The deterministic result id of a session: a retry or replay cannot duplicate it. */
export function resultIdFor(sessionId: string): string {
  return `result:${sessionId}`;
}

/**
 * Settings the app keeps for the player (already loaded in memory, so reads
 * are synchronous). Keys are namespaced: the shell's are `ludexa.*`, a game's
 * are `game.<gameId>.*` (see `GameSettings`).
 */
export interface SettingsPort {
  get(key: string): unknown;
  set(key: string, value: unknown): void | Promise<void>;
}

/** The shell's switches the SDK reads. A missing value means on. */
export const SETTINGS_KEYS = {
  sound: 'ludexa.sound',
  haptics: 'ludexa.haptics',
} as const;

/** Plays a bundled sound by id. The app provides it; no-op by default. */
export interface AudioPort {
  play(soundId: string): void;
}

/** Vibrates (`navigator.vibrate` or the Android bridge). No-op by default. */
export interface HapticsPort {
  vibrate(pattern: number | readonly number[]): void;
}
