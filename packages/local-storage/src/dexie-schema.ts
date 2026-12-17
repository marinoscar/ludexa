/**
 * The IndexedDB schema, as an append-only list of versions.
 *
 * MIGRATION POLICY: a version that has shipped is never edited, reordered or
 * removed. A change to the stored data is a new entry at the end of
 * `SCHEMA_VERSIONS` (its `stores` lists only the tables whose indexes change,
 * its `upgrade` converts the existing records), plus a fixture
 * `test/fixtures/v<previous>.json` of the version before it; the migration
 * test opens a database created at every earlier version and upgrades it.
 */
import type { Dexie, Transaction } from 'dexie';

export interface SchemaVersion {
  readonly version: number;
  /** Dexie store definitions for the tables added or changed in this version. */
  readonly stores: Readonly<Record<string, string | null>>;
  readonly upgrade?: (tx: Transaction) => Promise<void>;
  readonly description: string;
}

export const SCHEMA_VERSIONS: readonly SchemaVersion[] = [
  {
    version: 1,
    description: 'Initial schema: profiles, sessions (state stored as a structured value), results, achievements, settings, outbox, sync metadata.',
    stores: {
      profiles: 'id',
      sessions: 'id, profileId, [profileId+status]',
      results: 'id, &sessionId, profileId',
      achievements: 'id, profileId, &[profileId+gameId+achievementId]',
      settings: 'id, scopeKey, profileId, &[scopeKey+key]',
      outbox: 'opId, profileId, createdAt',
      syncMeta: 'key',
    },
  },
  {
    version: 2,
    description:
      'Sessions keep their state as JSON text (stateJson) so a damaged save is detectable; a state that cannot be written as JSON is kept as it was and the session marked corrupt. Adds the [profileId+gameId] session index.',
    stores: {
      sessions: 'id, profileId, [profileId+status], [profileId+gameId]',
    },
    async upgrade(tx) {
      await tx
        .table('sessions')
        .toCollection()
        .modify((session: Record<string, unknown>) => {
          if (typeof session.stateJson === 'string') return;
          let text: string | undefined;
          try {
            text = JSON.stringify(session.state);
          } catch {
            text = undefined;
          }
          if (text === undefined) {
            // Never drop data: keep the original value and quarantine the session.
            session.status = 'corrupt';
            session.quarantineReason = 'migration_v2_state_not_json';
            session.stateJson = '';
            return;
          }
          session.stateJson = text;
          delete session.state;
        });
    },
  },
];

/** The schema version this package ships. */
export const CURRENT_SCHEMA_VERSION = SCHEMA_VERSIONS[SCHEMA_VERSIONS.length - 1].version;

/** Declares versions 1..`upTo` on `db` (tests use a lower `upTo` to build an old database). */
export function declareSchema(db: Dexie, upTo: number = CURRENT_SCHEMA_VERSION): void {
  for (const entry of SCHEMA_VERSIONS) {
    if (entry.version > upTo) break;
    const version = db.version(entry.version).stores(entry.stores);
    if (entry.upgrade) version.upgrade(entry.upgrade);
  }
}
