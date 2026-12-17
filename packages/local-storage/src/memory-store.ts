/**
 * An in-memory `LocalStore` with the same semantics as the IndexedDB store
 * (both are built on `createLocalStore`). For tests of other packages; it
 * keeps nothing across a reload.
 */
import type { LocalStore, StoreOptions } from './contract.js';
import { ALL_TABLES, PRIMARY_KEYS, type Backend, type IndexName, type RecordTypes, type TableName, type Tx } from './core/backend.js';
import { createLocalStore } from './core/store.js';

type Tables = Map<TableName, Map<string, unknown>>;

export type MemoryStoreOptions = StoreOptions;

/** The memory store, with test hooks (the raw tables and a write fault injector). */
export interface MemoryLocalStore extends LocalStore {
  /** The raw stored records, by table and primary key. For tests only. */
  readonly tables: Tables;
  /** Makes the next write (put or delete) to `table` throw `error`. For tests only. */
  failNextWrite(table: TableName, error: unknown): void;
}

function indexFields(index: IndexName): string[] {
  return index.startsWith('[') ? index.slice(1, -1).split('+') : [index];
}

function clone<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryLocalStore {
  const tables: Tables = new Map(ALL_TABLES.map((t) => [t, new Map<string, unknown>()]));
  const faults = new Map<TableName, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;

  const checkFault = (table: TableName) => {
    if (faults.has(table)) {
      const error = faults.get(table);
      faults.delete(table);
      throw error;
    }
  };

  const tx: Tx = {
    async get<T extends TableName>(table: T, key: string) {
      return clone(tables.get(table)!.get(key)) as RecordTypes[T] | undefined;
    },
    async getRaw(table, key) {
      return clone(tables.get(table)!.get(key));
    },
    async put(table, record) {
      checkFault(table);
      const key = (record as unknown as Record<string, unknown>)[PRIMARY_KEYS[table]];
      if (typeof key !== 'string') throw Object.assign(new Error('Missing primary key'), { name: 'DataError' });
      tables.get(table)!.set(key, clone(record));
    },
    async delete(table, key) {
      checkFault(table);
      tables.get(table)!.delete(key);
    },
    async where(table, index, value) {
      const fields = indexFields(index);
      const wanted = Array.isArray(value) ? value : [value];
      return [...tables.get(table)!.values()]
        .filter((row) => fields.every((f, i) => (row as Record<string, unknown>)[f] === wanted[i]))
        .map(clone);
    },
    async all(table) {
      return [...tables.get(table)!.values()].map(clone);
    },
  };

  const backend: Backend = {
    transaction(mode, _tables, fn) {
      // One transaction at a time; a failed read-write transaction restores every table.
      const next = queue.then(async () => {
        if (closed) throw Object.assign(new Error('Store is closed'), { name: 'DatabaseClosedError' });
        const before = mode === 'rw' ? new Map([...tables].map(([name, rows]) => [name, new Map(rows)])) : undefined;
        try {
          return await fn(tx);
        } catch (error) {
          if (before) for (const [name, rows] of before) tables.set(name, rows);
          throw error;
        }
      });
      queue = next.catch(() => undefined);
      return next;
    },
    async close() {
      closed = true;
    },
  };

  const store = createLocalStore(backend, options);
  return Object.assign(store, {
    tables,
    failNextWrite(table: TableName, error: unknown) {
      faults.set(table, error);
    },
  });
}
