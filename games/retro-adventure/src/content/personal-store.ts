/**
 * Where the owner's game files live (#96): this device's IndexedDB, in the
 * game's own database (`ludexa-retro-adventure-packs`), apart from Ludexa's
 * database. So the files are never in a save, a backup, an export or cloud
 * sync, which read Ludexa's database only, and they outlive app and PWA
 * upgrades like any site data. They are the device's, shared by its profiles,
 * the way the bundled practice pack is; each profile's progress stays its own.
 *
 * One pack at a time. An import writes every file and then the pack record in
 * one transaction: storage that refuses a byte (quota) aborts all of it, so a
 * partial import never exists and the previous pack, if any, is unchanged.
 * The pack is ready only when its record says complete and every file is there.
 */
import type { PackManifest } from './manifest';

export const PACK_DB = 'ludexa-retro-adventure-packs';
const VERSION = 1;
const FILES = 'files';
const PACKS = 'packs';
const KEY = 'personal';

/**
 * Where the stored pack came from (E04): the server (with its sha256, so the shell can
 * tell whether the server's pack changed) or the player's own import. A record written
 * before E04 has no origin and counts as an own import.
 */
export type PackOrigin = { readonly source: 'server'; readonly sha256: string } | { readonly source: 'import' };

interface PackRecord {
  readonly id: typeof KEY;
  readonly manifest: PackManifest;
  readonly complete: true;
  readonly importedAt: number;
  readonly origin?: PackOrigin;
}

export type IdbFactoryLike = Pick<IDBFactory, 'open' | 'deleteDatabase'>;

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new DOMException('aborted', 'AbortError'));
  });

export class PackStoreError extends Error {
  constructor(
    readonly code: 'quota' | 'storage' | 'unavailable',
    detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'PackStoreError';
  }
}

function defaultFactory(): IdbFactoryLike | null {
  return typeof indexedDB === 'undefined' ? null : indexedDB;
}

export interface PersonalPackStore {
  /** The imported pack's manifest, or null when there is none (or it is incomplete). */
  manifest(): Promise<PackManifest | null>;
  read(path: string): Promise<Uint8Array>;
  /** Replaces the stored pack; `origin` defaults to an own import. */
  save(manifest: PackManifest, files: ReadonlyMap<string, Uint8Array>, origin?: PackOrigin): Promise<void>;
  /** Where the complete stored pack came from, or null when there is none. */
  origin(): Promise<PackOrigin | null>;
  remove(): Promise<void>;
}

export function personalPackStore(factory: IdbFactoryLike | null = defaultFactory()): PersonalPackStore {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (!factory) return Promise.reject(new PackStoreError('unavailable', 'no IndexedDB'));
    db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = factory.open(PACK_DB, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES);
        if (!d.objectStoreNames.contains(PACKS)) d.createObjectStore(PACKS, { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(new PackStoreError('unavailable', String(r.error)));
    });
    db.catch(() => (db = null));
    return db;
  };

  return {
    async manifest() {
      let d: IDBDatabase;
      try {
        d = await open();
      } catch {
        return null;
      }
      const tx = d.transaction([PACKS, FILES], 'readonly');
      const record = (await request(tx.objectStore(PACKS).get(KEY))) as PackRecord | undefined;
      if (!record || record.complete !== true) return null;
      const count = await request(tx.objectStore(FILES).count());
      return count === record.manifest.files.length ? record.manifest : null;
    },
    async read(path) {
      const d = await open();
      const value = (await request(d.transaction(FILES, 'readonly').objectStore(FILES).get(path))) as ArrayBuffer | Uint8Array | undefined;
      if (value === undefined) throw new PackStoreError('storage', `missing ${path}`);
      return value instanceof Uint8Array ? value : new Uint8Array(value);
    },
    async origin() {
      let d: IDBDatabase;
      try {
        d = await open();
      } catch {
        return null;
      }
      const record = (await request(d.transaction(PACKS, 'readonly').objectStore(PACKS).get(KEY))) as PackRecord | undefined;
      if (!record || record.complete !== true) return null;
      return record.origin ?? { source: 'import' };
    },
    async save(manifest, files, origin = { source: 'import' }) {
      const d = await open();
      const tx = d.transaction([FILES, PACKS], 'readwrite');
      const finished = done(tx);
      try {
        tx.objectStore(PACKS).clear();
        tx.objectStore(FILES).clear();
        for (const f of manifest.files) {
          const bytes = files.get(f.path);
          if (!bytes) throw new PackStoreError('storage', `missing ${f.path}`);
          tx.objectStore(FILES).put(bytes.slice().buffer, f.path);
        }
        const record: PackRecord = { id: KEY, manifest, complete: true, importedAt: Date.now(), origin };
        tx.objectStore(PACKS).put(record);
      } catch (error) {
        tx.abort();
        await finished.catch(() => undefined);
        throw error instanceof PackStoreError ? error : new PackStoreError('storage', String(error));
      }
      try {
        await finished;
      } catch (error) {
        const name = (error as DOMException | null)?.name;
        throw new PackStoreError(name === 'QuotaExceededError' ? 'quota' : 'storage', String(name ?? error));
      }
    },
    async remove() {
      const d = await open();
      const tx = d.transaction([FILES, PACKS], 'readwrite');
      tx.objectStore(PACKS).clear();
      tx.objectStore(FILES).clear();
      await done(tx);
    },
  };
}

/** Whether there is room for `bytes` more (true when the browser does not say). */
export async function hasRoomFor(bytes: number, storage: Pick<StorageManager, 'estimate'> | undefined = typeof navigator === 'undefined' ? undefined : navigator.storage): Promise<boolean> {
  try {
    const estimate = await storage?.estimate?.();
    if (!estimate || typeof estimate.quota !== 'number' || typeof estimate.usage !== 'number') return true;
    return estimate.quota - estimate.usage > bytes * 1.1;
  } catch {
    return true;
  }
}
