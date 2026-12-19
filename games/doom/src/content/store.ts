/**
 * Where the server's DOOM-engine pack lives on a device (#170): this device's IndexedDB,
 * in the game's own database (`ludexa-doom-packs`), apart from Ludexa's database.
 * So the pack is never in a save, a backup, an export or cloud sync. One pack at a
 * time, written in one transaction: a refused write leaves the previous pack as it was.
 * The archive is kept whole (it was checked when it arrived) and read per game.
 */
import type { DoomPackManifest } from '@ludexa/game-packs';

export const PACK_DB = 'ludexa-doom-packs';
const STORE = 'packs';
const KEY = 'server';

export interface StoredDoomPack {
  readonly manifest: DoomPackManifest;
  readonly archive: Uint8Array;
  readonly sha256: string;
}

interface Row {
  readonly id: typeof KEY;
  readonly manifest: DoomPackManifest;
  readonly archive: ArrayBuffer;
  readonly sha256: string;
}

export type IdbFactoryLike = Pick<IDBFactory, 'open' | 'deleteDatabase'>;

export interface DoomPackStore {
  read(): Promise<StoredDoomPack | null>;
  save(pack: StoredDoomPack): Promise<void>;
  remove(): Promise<void>;
}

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

export function doomPackStore(factory: IdbFactoryLike | null = typeof indexedDB === 'undefined' ? null : indexedDB): DoomPackStore {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (!factory) return Promise.reject(new Error('no IndexedDB'));
    db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = factory.open(PACK_DB, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => {
        db = null;
        reject(r.error);
      };
    });
    return db;
  };
  return {
    async read() {
      const tx = (await open()).transaction(STORE, 'readonly');
      const row = (await request(tx.objectStore(STORE).get(KEY))) as Row | undefined;
      return row ? { manifest: row.manifest, archive: new Uint8Array(row.archive), sha256: row.sha256 } : null;
    },
    async save(pack) {
      const tx = (await open()).transaction(STORE, 'readwrite');
      const archive = pack.archive.slice().buffer as ArrayBuffer;
      tx.objectStore(STORE).put({ id: KEY, manifest: pack.manifest, archive, sha256: pack.sha256 } satisfies Row);
      await done(tx);
    },
    async remove() {
      const tx = (await open()).transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(KEY);
      await done(tx);
    },
  };
}

let shared: DoomPackStore | null = null;
/** The device's one store. */
export const sharedDoomPackStore = () => (shared ??= doomPackStore());
