import { createDexieStore, createMemoryStore, requestPersistentStorage, type LocalStore, type Profile } from '@ludexa/local-storage';

/** Whether this device keeps what is played: `ok` (IndexedDB) or `unavailable` (memory only, this visit). */
export type StorageHealth = 'ok' | 'unavailable';

export interface AppStore {
  readonly store: LocalStore;
  readonly health: StorageHealth;
  /** The default profile, created silently ("Player 1") on the first launch. */
  readonly defaultProfile: Profile;
}

type StoreFactory = () => LocalStore;

let factory: StoreFactory = () => createDexieStore();
let opening: Promise<AppStore> | null = null;

/**
 * The app's one local store, opened lazily on first use.
 *
 * It opens IndexedDB and makes sure the default profile exists. When the
 * device's storage cannot be used (no IndexedDB, blocked, denied), the app runs
 * on a memory store for this visit with `health: 'unavailable'`: every game
 * still plays, the shell says quietly that progress is not kept. Persistent
 * storage is requested in the background and never delays the first render.
 */
export function openAppStore(): Promise<AppStore> {
  if (opening === null) opening = open();
  return opening;
}

async function open(): Promise<AppStore> {
  let store: LocalStore | null = null;
  try {
    store = factory();
    const defaultProfile = await store.ensureDefaultProfile();
    void requestPersistentStorage().catch(() => undefined);
    return { store, health: 'ok', defaultProfile };
  } catch {
    await store?.close().catch(() => undefined);
    const memory = createMemoryStore();
    return { store: memory, health: 'unavailable', defaultProfile: await memory.ensureDefaultProfile() };
  }
}

/** Tests: use another store (fake-indexeddb, a failing one) and forget the opened one. */
export function setLocalStoreFactory(next: StoreFactory | null): void {
  factory = next ?? (() => createDexieStore());
  opening = null;
}
