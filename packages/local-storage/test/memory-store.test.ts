import { createMemoryStore } from '../src/index.js';
import { runContractSuite } from './contract.suite.js';

runContractSuite('memory', async () => {
  const store = createMemoryStore();
  return {
    store,
    failNextWrite: (table, error) => store.failNextWrite(table, error),
    putRaw: async (table, record) => {
      store.tables.get(table)!.set(String(record.id ?? record.opId ?? record.key), structuredClone(record));
    },
    getRaw: async (table, key) => structuredClone(store.tables.get(table)!.get(key)),
    // The memory store keeps nothing across a reload: the "second instance" is the same store.
    reopen: async () => store,
  };
});
