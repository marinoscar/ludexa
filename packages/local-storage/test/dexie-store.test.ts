import 'fake-indexeddb/auto';
import { afterEach, vi } from 'vitest';
import { createDexieStore, type DexieLocalStore } from '../src/index.js';
import { runContractSuite } from './contract.suite.js';

const opened: DexieLocalStore[] = [];
let counter = 0;

afterEach(async () => {
  vi.restoreAllMocks();
  while (opened.length) await opened.pop()!.close();
});

runContractSuite('dexie (fake-indexeddb)', async () => {
  const name = `ludexa-test-${++counter}-${crypto.randomUUID()}`;
  const store = createDexieStore({ name });
  opened.push(store);
  return {
    store,
    failNextWrite: (table, error) => {
      vi.spyOn(store.db.table(table), 'put').mockImplementationOnce(() => {
        throw error;
      });
    },
    putRaw: async (table, record) => {
      await store.db.table(table).put(record);
    },
    getRaw: (table, key) => store.db.table(table).get(key),
    reopen: async () => {
      const other = createDexieStore({ name });
      opened.push(other);
      return other;
    },
  };
});
