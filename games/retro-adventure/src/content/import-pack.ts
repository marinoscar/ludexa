/**
 * Importing the owner's game files (#96), start to finish: read the chosen
 * file (no URL, no download: a local file only), check it off the main thread
 * (`import.worker.ts`; in the same thread only where workers are missing),
 * check there is room, then store it in one transaction (`personal-store.ts`).
 * Works with no network at all. The pack is "Ready offline" only when the whole
 * import succeeded; any refusal leaves the previous pack as it was.
 */
import type { PackManifest } from './manifest';
import { ARCHIVE_LIMITS, PackImportError, validatePackArchive, type PackImportErrorCode, type ValidatedPack } from './import';
import { hasRoomFor, PackStoreError, personalPackStore, type PackOrigin, type PersonalPackStore } from './personal-store';

export type StartWorker = () => Worker | null;

class WorkerUnavailable extends Error {}

const defaultWorker: StartWorker = () => {
  try {
    return typeof Worker === 'undefined' ? null : new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module', name: 'retro-adventure-import' });
  } catch {
    return null;
  }
};

function validateInWorker(worker: Worker, archive: ArrayBuffer, onProgress: (p: number) => void): Promise<ValidatedPack> {
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent) => {
      const m = event.data as { type: string; progress?: number; manifest?: PackManifest; entries?: [string, ArrayBuffer][]; code?: PackImportErrorCode; detail?: string };
      if (m.type === 'progress') onProgress(m.progress ?? 0);
      else if (m.type === 'done') resolve({ manifest: m.manifest!, files: new Map(m.entries!.map(([p, b]) => [p, new Uint8Array(b)])) });
      else reject(new PackImportError(m.code ?? 'corrupt', m.detail ?? ''));
    };
    // A worker that cannot start (or stops) is not the archive's fault: the caller checks in this thread.
    worker.onerror = (event) => {
      event.preventDefault?.();
      reject(new WorkerUnavailable());
    };
    worker.postMessage({ archive }, [archive]);
  });
}

export interface ImportOptions {
  readonly store?: PersonalPackStore;
  readonly startWorker?: StartWorker;
  /** 0–1 while the files are checked. */
  readonly onProgress?: (progress: number) => void;
  readonly roomFor?: (bytes: number) => Promise<boolean>;
  /** Where the archive came from (E04: the server pack's sha256); an own import by default. */
  readonly origin?: PackOrigin;
}

/** Imports one archive; resolves with the stored manifest, or throws `PackImportError`. */
export async function importPackFile(file: Blob, options: ImportOptions = {}): Promise<PackManifest> {
  const store = options.store ?? personalPackStore();
  const onProgress = options.onProgress ?? (() => undefined);
  if (file.size > ARCHIVE_LIMITS.maxArchiveBytes) throw new PackImportError('too_large', 'archive');
  const archive = await file.arrayBuffer();
  const worker = (options.startWorker ?? defaultWorker)();
  let pack: ValidatedPack | null = null;
  // The archive is copied for the worker, so the same bytes stay here for the fallback.
  try {
    if (worker) pack = await validateInWorker(worker, archive.slice(0), onProgress);
  } catch (error) {
    if (!(error instanceof WorkerUnavailable)) throw error;
  } finally {
    worker?.terminate();
  }
  pack ??= await validatePackArchive(new Uint8Array(archive), { onProgress });
  const total = pack.manifest.files.reduce((sum, f) => sum + f.bytes, 0);
  if (!(await (options.roomFor ?? hasRoomFor)(total))) throw new PackImportError('quota', String(total));
  try {
    await store.save(pack.manifest, pack.files, options.origin);
  } catch (error) {
    throw new PackImportError(error instanceof PackStoreError && error.code === 'quota' ? 'quota' : 'storage', String(error));
  }
  // Ask the browser to keep the files under storage pressure; a refusal changes nothing.
  void (typeof navigator !== 'undefined' ? navigator.storage?.persist?.() : undefined)?.catch?.(() => undefined);
  return pack.manifest;
}
