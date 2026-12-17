/**
 * The IndexedDB store (Dexie 4). One database, `ludexa`, on the app's origin.
 * The Android app uses the same adapter on its stable app-local origin in
 * epic #2; a SQLite adapter is a follow-up.
 */
import { Dexie } from 'dexie';
import type { LocalStore, StoreOptions } from './contract.js';
import type { Backend, IndexName, RecordTypes, TableName, Tx } from './core/backend.js';
import { createLocalStore } from './core/store.js';
import { declareSchema } from './dexie-schema.js';

export const DEFAULT_DATABASE_NAME = 'ludexa';

export interface DexieStoreOptions extends StoreOptions {
  /** Database name. Default `ludexa`. */
  readonly name?: string;
  /** IndexedDB factory and key range, when not the global ones (tests, workers). */
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
}

/** The IndexedDB store. `db` is exposed for tests and diagnostics only; game code never touches it. */
export interface DexieLocalStore extends LocalStore {
  readonly db: Dexie;
}

/** Opens (lazily, on first use) the Ludexa database, upgrading it to the current schema version. */
export function createDexieStore(options: DexieStoreOptions = {}): DexieLocalStore {
  const db = new Dexie(options.name ?? DEFAULT_DATABASE_NAME, {
    ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
    ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
  });
  declareSchema(db);

  const tx: Tx = {
    get<T extends TableName>(table: T, key: string) {
      return db.table(table).get(key) as Promise<RecordTypes[T] | undefined>;
    },
    getRaw(table, key) {
      return db.table(table).get(key);
    },
    // Return Dexie's own promises (no `async` wrapper) so every step stays inside the transaction's zone.
    put(table, record) {
      return db
        .table(table)
        .put(record)
        .then(() => undefined);
    },
    delete(table, key) {
      return db.table(table).delete(key);
    },
    where(table, index: IndexName, value) {
      return db
        .table(table)
        .where(index)
        .equals(Array.isArray(value) ? [...value] : (value as string))
        .toArray();
    },
    all(table) {
      return db.table(table).toArray();
    },
  };

  const backend: Backend = {
    transaction(mode, tables, fn) {
      return db.transaction(mode, [...tables], () => fn(tx));
    },
    async close() {
      db.close();
    },
  };

  return Object.assign(createLocalStore(backend, options), { db });
}
