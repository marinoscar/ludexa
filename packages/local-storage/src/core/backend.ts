/**
 * The internal backend seam. The store's semantics (`createLocalStore`) are
 * written once against this interface; the Dexie and memory stores only
 * implement transactions and keyed reads and writes. Not exported publicly.
 */
import type { AchievementUnlock, GameResult, OutboxEntry, Profile, SessionStatus } from '../contract.js';

export type TableName = 'profiles' | 'sessions' | 'results' | 'achievements' | 'settings' | 'outbox' | 'syncMeta';

export const ALL_TABLES: readonly TableName[] = ['profiles', 'sessions', 'results', 'achievements', 'settings', 'outbox', 'syncMeta'];

/** The primary key field of each table. */
export const PRIMARY_KEYS: Record<TableName, string> = {
  profiles: 'id',
  sessions: 'id',
  results: 'id',
  achievements: 'id',
  settings: 'id',
  outbox: 'opId',
  syncMeta: 'key',
};

/**
 * Equality indexes the core queries by. A compound index is written in Dexie
 * syntax (`[a+b]`) and queried with an array value.
 */
export type IndexName =
  | 'profileId'
  | 'sessionId'
  | '[profileId+status]'
  | '[profileId+gameId+achievementId]'
  | '[scopeKey+key]'
  | 'scopeKey';

/** A session as stored: the state is kept as JSON text so a damaged save is detectable. */
export interface StoredSession {
  id: string;
  profileId: string;
  gameId: string;
  saveSchemaVersion: number;
  mode: string;
  seed: number;
  stateJson: string;
  revision: number;
  status: SessionStatus;
  quarantineReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredSetting {
  id: string;
  /** `global`, `profile:<profileId>` or `game:<profileId>:<gameId>`. */
  scopeKey: string;
  kind: 'global' | 'profile' | 'game';
  profileId?: string;
  gameId?: string;
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface StoredSyncMeta {
  key: string;
  value: unknown;
}

export interface RecordTypes {
  profiles: Profile;
  sessions: StoredSession;
  results: GameResult;
  achievements: AchievementUnlock;
  settings: StoredSetting;
  outbox: OutboxEntry;
  syncMeta: StoredSyncMeta;
}

export interface Tx {
  get<T extends TableName>(table: T, key: string): Promise<RecordTypes[T] | undefined>;
  /** Raw read, for records that may not match their type (corruption checks). */
  getRaw(table: TableName, key: string): Promise<unknown>;
  put<T extends TableName>(table: T, record: RecordTypes[T]): Promise<void>;
  delete(table: TableName, key: string): Promise<void>;
  where<T extends TableName>(table: T, index: IndexName, value: string | readonly string[]): Promise<unknown[]>;
  all(table: TableName): Promise<unknown[]>;
}

export interface Backend {
  /**
   * Runs `fn` in one transaction over `tables`. A rejected `fn` rolls back
   * every write it made. Read-write transactions over the same tables never
   * interleave.
   */
  transaction<R>(mode: 'r' | 'rw', tables: readonly TableName[], fn: (tx: Tx) => Promise<R>): Promise<R>;
  close(): Promise<void>;
}
