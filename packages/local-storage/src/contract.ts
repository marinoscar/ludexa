/**
 * The local persistence contract (VISION §7.1).
 *
 * Game code, the game SDK, the shell and sync depend on these types only,
 * never on Dexie or IndexedDB. Two implementations ship with the package:
 * `createDexieStore()` (IndexedDB, the real one) and `createMemoryStore()`
 * (in memory, for tests of other packages). Both run the same contract suite.
 *
 * Every record has a stable UUID (`crypto.randomUUID()`), ISO 8601
 * timestamps, and every query that touches a player's data takes the
 * profile id: one profile never sees another's sessions, results,
 * achievements or settings.
 */

/** A JSON value: what a game may put in a save, a result or a setting. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** A local player profile. Profiles are permanent and need no account. */
export interface Profile {
  readonly id: string;
  readonly name: string;
  readonly avatar?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Exactly one profile is the default (the one opened on launch). */
  readonly isDefault: boolean;
}

export interface NewProfile {
  readonly name: string;
  readonly avatar?: string;
  /** Optional caller-chosen UUID; generated when absent. */
  readonly id?: string;
}

export interface ProfilePatch {
  readonly name?: string;
  /** `null` removes the avatar. */
  readonly avatar?: string | null;
}

/**
 * `corrupt` is set only by `quarantineSession`: the record is kept, never
 * deleted, and no longer offered as a game to resume.
 */
export type SessionStatus = 'active' | 'finished' | 'abandoned' | 'corrupt';

/** A saved game in progress (or finished). */
export interface GameSession {
  readonly id: string;
  readonly profileId: string;
  readonly gameId: string;
  /** The game's own save format version, so a game can migrate its state. */
  readonly saveSchemaVersion: number;
  readonly mode: string;
  readonly seed: number;
  /** The game's state, a JSON value. */
  readonly state: unknown;
  /** 1 on create, +1 on every save (optimistic concurrency). */
  readonly revision: number;
  readonly status: SessionStatus;
  /** Why the session was quarantined, when `status` is `corrupt`. */
  readonly quarantineReason?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface NewSession {
  readonly profileId: string;
  readonly gameId: string;
  readonly saveSchemaVersion: number;
  readonly mode: string;
  readonly seed: number;
  readonly state: unknown;
  readonly id?: string;
}

export interface SessionUpdate {
  readonly state: unknown;
  /**
   * When given, the save fails with a `ConflictError` unless the stored
   * revision equals it (another tab or a stale copy saved in between).
   */
  readonly expectedRevision?: number;
  /** Optional status change (for example `abandoned`). Not `corrupt`. */
  readonly status?: Exclude<SessionStatus, 'corrupt'>;
  /**
   * The game's save format version `state` is written in, when it changed (a save
   * migrated on load and written back in the current version). Omitted: unchanged.
   */
  readonly saveSchemaVersion?: number;
}

/**
 * A validator for a session's state, supplied by the game. Return `false` or
 * throw to report the save as corrupt.
 */
export type StateValidator = (state: unknown) => boolean;

export interface GetSessionOptions {
  readonly validate?: StateValidator;
}

/** A session that could not be read. It is still stored; nothing was deleted. */
export interface CorruptSessionInfo {
  readonly id: string;
  readonly gameId?: string;
  readonly reason: string;
}

export interface SessionList {
  readonly sessions: GameSession[];
  /** Sessions whose stored record could not be decoded (reported, never dropped). */
  readonly corrupt: CorruptSessionInfo[];
}

export interface SessionFilter {
  readonly gameId?: string;
  readonly status?: SessionStatus;
  readonly validate?: StateValidator;
}

export type ResultOutcome = 'won' | 'lost' | 'abandoned';

/** An immutable game result. At most one exists per session. */
export interface GameResult {
  readonly id: string;
  readonly profileId: string;
  readonly gameId: string;
  readonly sessionId: string;
  readonly mode: string;
  readonly seed: number;
  readonly outcome: ResultOutcome;
  readonly score?: number;
  readonly moves?: number;
  readonly activeTimeMs?: number;
  /** Game-specific completion metadata (JSON). */
  readonly data: unknown;
  readonly finishedAt: string;
}

export interface NewResult {
  /**
   * Optional caller-chosen UUID. Passing the same id again (a retry or a
   * replay) returns the stored result instead of writing a second one.
   */
  readonly id?: string;
  readonly profileId: string;
  readonly gameId: string;
  readonly sessionId: string;
  readonly mode: string;
  readonly seed: number;
  readonly outcome: ResultOutcome;
  readonly score?: number;
  readonly moves?: number;
  readonly activeTimeMs?: number;
  readonly data?: unknown;
  readonly finishedAt?: string;
}

export interface RecordResultOutcome {
  readonly result: GameResult;
  /** `false` when a result already existed for this id or this session. */
  readonly created: boolean;
}

export interface AchievementUnlock {
  readonly id: string;
  readonly profileId: string;
  readonly gameId: string;
  readonly achievementId: string;
  readonly unlockedAt: string;
}

export interface NewAchievementUnlock {
  readonly profileId: string;
  readonly gameId: string;
  readonly achievementId: string;
  readonly unlockedAt?: string;
  readonly id?: string;
}

export interface UnlockOutcome {
  readonly unlock: AchievementUnlock;
  /** `false` when this achievement was already unlocked for the profile. */
  readonly created: boolean;
}

/** Where a setting applies. Global settings belong to the device. */
export type SettingScope =
  | { readonly kind: 'global' }
  | { readonly kind: 'profile'; readonly profileId: string }
  | { readonly kind: 'game'; readonly profileId: string; readonly gameId: string };

export interface SettingRecord {
  readonly id: string;
  readonly scope: SettingScope;
  readonly key: string;
  readonly value: unknown;
  readonly updatedAt: string;
}

export type OutboxEntity = 'result' | 'achievement' | 'setting';

/** A pending sync operation (consumed by cloud sync, E01.13). */
export interface OutboxEntry {
  /** Globally unique operation id: the idempotency key for the server. */
  readonly opId: string;
  readonly profileId: string;
  readonly entity: OutboxEntity;
  readonly entityId: string;
  /** Version of the payload shape for `entity`. */
  readonly payloadVersion: number;
  readonly payload: unknown;
  readonly createdAt: string;
  readonly attempts: number;
  readonly nextAttemptAt?: string;
}

export interface OutboxQuery {
  readonly profileId?: string;
  /** Only entries with no `nextAttemptAt` or one at or before this time. */
  readonly dueAt?: string;
  readonly limit?: number;
}

export interface SyncMeta {
  readonly key: string;
  readonly value: unknown;
}

/** Per-write options. */
export interface WriteOptions {
  /**
   * Add a sync outbox entry in the same transaction as the write. Defaults to
   * the store's `outbox` option (itself `true` by default). Global settings
   * never produce an outbox entry.
   */
  readonly outbox?: boolean;
}

/** Options shared by every store implementation. */
export interface StoreOptions {
  /** Default for `WriteOptions.outbox`. Default `true`. */
  readonly outbox?: boolean;
  /** Clock, for tests. Default `() => new Date()`. */
  readonly now?: () => Date;
}

/** Everything a store holds for some profiles, as stored (used by export). */
export interface StoreSnapshot {
  readonly profiles: Profile[];
  readonly sessions: SnapshotSession[];
  readonly results: GameResult[];
  readonly achievements: AchievementUnlock[];
  readonly settings: SettingRecord[];
}

/**
 * A session in a snapshot. A session whose state could not be decoded keeps
 * its stored text in `rawState` (and has no `state`), so nothing is lost.
 */
export type SnapshotSession = Omit<GameSession, 'state'> & { readonly state?: unknown; readonly rawState?: string };

export type ImportMode = 'merge' | 'replace';

export interface ImportSummary {
  readonly profiles: number;
  readonly sessions: number;
  readonly results: number;
  readonly achievements: number;
  readonly settings: number;
  /** Records skipped because an equal or newer copy was already stored. */
  readonly skipped: number;
}

/** A profile or game setting as cloud sync pulls it; `deleted` is a tombstone. */
export interface RemoteSetting {
  readonly scope: Exclude<SettingScope, { readonly kind: 'global' }>;
  readonly key: string;
  readonly value: unknown;
  readonly updatedAt: string;
  readonly deleted: boolean;
}

/**
 * Records pulled from the cloud (E01.13), applied by `applyRemote`. Profiles
 * listed here are created when missing (never renamed or overwritten).
 */
export interface RemoteChanges {
  readonly profiles?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly results?: readonly GameResult[];
  readonly achievements?: readonly AchievementUnlock[];
  readonly settings?: readonly RemoteSetting[];
}

export interface ApplyRemoteSummary {
  readonly profiles: number;
  readonly results: number;
  readonly achievements: number;
  readonly settings: number;
  /** Records already present, older than the local copy, or for a profile this device does not have. */
  readonly skipped: number;
}

/** The asynchronous repository every caller depends on. */
export interface LocalStore {
  // Profiles
  /** Returns the default profile, creating "Player 1" on first launch. Idempotent, also under concurrent calls. */
  ensureDefaultProfile(): Promise<Profile>;
  createProfile(input: NewProfile): Promise<Profile>;
  getProfile(id: string): Promise<Profile | undefined>;
  listProfiles(): Promise<Profile[]>;
  updateProfile(id: string, patch: ProfilePatch): Promise<Profile>;
  setDefaultProfile(id: string): Promise<Profile>;
  /** Deletes a profile and all its data, outbox entries included, in one transaction. */
  deleteProfile(id: string): Promise<void>;

  // Game sessions
  createSession(input: NewSession): Promise<GameSession>;
  /** `undefined` when absent or owned by another profile; throws `corrupt_record` when unreadable. */
  getSession(profileId: string, id: string, options?: GetSessionOptions): Promise<GameSession | undefined>;
  saveSession(profileId: string, id: string, update: SessionUpdate): Promise<GameSession>;
  listSessions(profileId: string, filter?: SessionFilter): Promise<SessionList>;
  /** Active sessions ("Pick up where you left off"), newest first. */
  listActiveSessions(profileId: string, gameId?: string): Promise<SessionList>;
  /** Marks a session `corrupt` with a reason. Never deletes it. */
  quarantineSession(profileId: string, id: string, reason: string): Promise<void>;

  // Results
  /**
   * Records an immutable result and closes its session (finished, or abandoned
   * for an abandoned outcome), with its outbox entry, in one transaction.
   * Idempotent by result id and by session id.
   */
  recordResult(input: NewResult, options?: WriteOptions): Promise<RecordResultOutcome>;
  getResult(profileId: string, id: string): Promise<GameResult | undefined>;
  getResultForSession(profileId: string, sessionId: string): Promise<GameResult | undefined>;
  /** Newest first. */
  listResults(profileId: string, filter?: { readonly gameId?: string }): Promise<GameResult[]>;

  // Achievements
  unlockAchievement(input: NewAchievementUnlock, options?: WriteOptions): Promise<UnlockOutcome>;
  listAchievements(profileId: string, gameId?: string): Promise<AchievementUnlock[]>;

  // Settings
  getSetting<T = unknown>(scope: SettingScope, key: string): Promise<T | undefined>;
  setSetting(scope: SettingScope, key: string, value: unknown, options?: WriteOptions): Promise<SettingRecord>;
  deleteSetting(scope: SettingScope, key: string, options?: WriteOptions): Promise<void>;
  /** The settings of exactly this scope. */
  listSettings(scope: SettingScope): Promise<SettingRecord[]>;

  // Sync outbox and metadata
  /** Oldest first. */
  listOutbox(query?: OutboxQuery): Promise<OutboxEntry[]>;
  /** Removes acknowledged entries; returns how many were removed. */
  ackOutbox(opIds: readonly string[]): Promise<number>;
  /** Increments `attempts` and sets `nextAttemptAt`; `undefined` when the entry is gone. */
  bumpOutboxAttempt(opId: string, nextAttemptAt?: string): Promise<OutboxEntry | undefined>;
  getSyncMeta(key: string): Promise<unknown>;
  setSyncMeta(key: string, value: unknown): Promise<void>;

  // Export and import (see export-import.ts for the file format)
  /** Reads the given profiles (all when absent) and, for a full snapshot, the global settings. */
  snapshot(profileIds?: readonly string[]): Promise<StoreSnapshot>;
  /** Writes an already validated snapshot in one transaction. Use `importData` instead. */
  applySnapshot(data: StoreSnapshot, mode: ImportMode, options?: WriteOptions): Promise<ImportSummary>;

  // Cloud sync (E01.13)
  /**
   * Applies records pulled from the cloud in one transaction, never adding an
   * outbox entry. Results are inserted when their id and session are new;
   * an achievement unlock is added, or moved to the earlier `unlockedAt`;
   * a setting is written (or, for a tombstone, deleted) when it is at least
   * as new as the local copy and no newer local deletion is still queued.
   * Global settings are never touched. Idempotent.
   */
  applyRemote(changes: RemoteChanges): Promise<ApplyRemoteSummary>;

  close(): Promise<void>;
}
