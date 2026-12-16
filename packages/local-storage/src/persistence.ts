/**
 * Asks the browser to keep Ludexa's storage (not evict it under pressure),
 * where the browser offers it. Never throws: a refusal or a missing API is
 * reported in the result, and play continues either way.
 */
export interface PersistenceStatus {
  /** `true` when the browser granted (or had already granted) persistent storage. */
  readonly persisted: boolean;
  /** `false` when the browser has no `navigator.storage.persist()`. */
  readonly supported: boolean;
  /** Bytes used by this origin, when the browser reports it. */
  readonly usage?: number;
  /** Bytes available to this origin, when the browser reports it. */
  readonly quota?: number;
}

type StorageLike = Partial<Pick<StorageManager, 'persist' | 'persisted' | 'estimate'>>;

function defaultStorage(): StorageLike | undefined {
  try {
    return typeof navigator === 'undefined' ? undefined : (navigator.storage as StorageLike | undefined);
  } catch {
    return undefined;
  }
}

/** Reads the current state without asking for anything. */
export async function getPersistenceStatus(storage: StorageLike | undefined = defaultStorage()): Promise<PersistenceStatus> {
  return status(storage, false);
}

/** Asks for persistent storage when not already granted, then reports the state. */
export async function requestPersistentStorage(storage: StorageLike | undefined = defaultStorage()): Promise<PersistenceStatus> {
  return status(storage, true);
}

async function status(storage: StorageLike | undefined, ask: boolean): Promise<PersistenceStatus> {
  const supported = typeof storage?.persist === 'function';
  let persisted = false;
  try {
    if (typeof storage?.persisted === 'function') persisted = (await storage.persisted()) === true;
    if (!persisted && ask && supported) persisted = (await storage!.persist!()) === true;
  } catch {
    persisted = false;
  }
  let usage: number | undefined;
  let quota: number | undefined;
  try {
    if (typeof storage?.estimate === 'function') {
      const estimate = await storage.estimate();
      usage = typeof estimate?.usage === 'number' ? estimate.usage : undefined;
      quota = typeof estimate?.quota === 'number' ? estimate.quota : undefined;
    }
  } catch {
    // An estimate is optional.
  }
  return {
    persisted,
    supported,
    ...(usage === undefined ? {} : { usage }),
    ...(quota === undefined ? {} : { quota }),
  };
}
