import { describe, expect, it } from 'vitest';
import { createDexieStore, isStorageError, StorageError, toStorageError } from '../src/index.js';

describe('storage errors', () => {
  it('maps quota, constraint and availability failures, also when wrapped', () => {
    const quota = new DOMException('full', 'QuotaExceededError');
    expect((toStorageError(quota) as StorageError).code).toBe('quota_exceeded');
    expect((toStorageError({ name: 'AbortError', inner: quota }) as StorageError).code).toBe('quota_exceeded');
    expect((toStorageError(new DOMException('dup', 'ConstraintError')) as StorageError).code).toBe('conflict');
    expect((toStorageError({ name: 'MissingAPIError' }) as StorageError).code).toBe('unavailable');
    const plain = new TypeError('a bug');
    expect(toStorageError(plain)).toBe(plain);
  });

  it('reports a store that cannot open as unavailable', async () => {
    const broken = {
      open() {
        throw new DOMException('blocked by the browser', 'SecurityError');
      },
    } as unknown as IDBFactory;
    const store = createDexieStore({ name: 'unavailable', indexedDB: broken, IDBKeyRange: {} as typeof IDBKeyRange });
    const error = await store.listProfiles().catch((e: unknown) => e);
    expect(isStorageError(error, 'unavailable')).toBe(true);
  });
});
