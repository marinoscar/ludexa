import { describe, expect, it } from 'vitest';
import { getPersistenceStatus, requestPersistentStorage } from '../src/index.js';

describe('requestPersistentStorage', () => {
  it('asks when not yet persisted and reports usage and quota', async () => {
    let asked = 0;
    const storage = {
      persisted: async () => false,
      persist: async () => {
        asked += 1;
        return true;
      },
      estimate: async () => ({ usage: 1024, quota: 1_000_000 }),
    };
    expect(await requestPersistentStorage(storage)).toEqual({ persisted: true, supported: true, usage: 1024, quota: 1_000_000 });
    expect(asked).toBe(1);
  });

  it('does not ask again when already persisted', async () => {
    const storage = { persisted: async () => true, persist: async () => { throw new Error('should not ask'); } };
    expect(await requestPersistentStorage(storage)).toEqual({ persisted: true, supported: true });
  });

  it('reports a refusal without throwing', async () => {
    const storage = { persisted: async () => false, persist: async () => false };
    expect(await requestPersistentStorage(storage)).toEqual({ persisted: false, supported: true });
  });

  it('never throws when the API fails or is missing', async () => {
    const failing = {
      persisted: async () => { throw new Error('denied'); },
      persist: async () => { throw new Error('denied'); },
      estimate: async () => { throw new Error('denied'); },
    };
    expect(await requestPersistentStorage(failing)).toEqual({ persisted: false, supported: true });
    expect(await requestPersistentStorage(undefined)).toEqual({ persisted: false, supported: false });
    expect(await requestPersistentStorage({})).toEqual({ persisted: false, supported: false });
  });

  it('getPersistenceStatus only reads', async () => {
    const storage = { persisted: async () => false, persist: async () => { throw new Error('should not ask'); } };
    expect(await getPersistenceStatus(storage)).toEqual({ persisted: false, supported: true });
  });
});
