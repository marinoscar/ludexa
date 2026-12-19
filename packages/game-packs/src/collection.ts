/**
 * The shared device-side check for a "collection" pack (#170, #171): a pack whose
 * `pack.json` lists its files and the games in it (DOOM's game files, ScummVM's
 * adventures). Each pack type parses its own manifest; this checks the archive
 * around it the way a device receives it: a strict ZIP with `pack.json`, every
 * listed file present with its size and sha256, and no file the manifest does not
 * list. Errors name a path or a field, never a file's content.
 */
import type { Sha256 } from './manifest.js';
import { listZip, readZipEntry, ZipError, type ZipLimits } from './zip-read.js';

export type CollectionPackErrorCode = 'not_a_pack' | 'bad_manifest' | 'bad_path' | 'missing_file' | 'extra_file' | 'checksum' | 'bad_zip' | 'too_large';

export class CollectionPackError extends Error {
  constructor(
    readonly code: CollectionPackErrorCode,
    /** A path or a field, never a file's content. */
    readonly detail: string,
  ) {
    super(`Pack refused: ${code} (${detail})`);
    this.name = 'CollectionPackError';
  }
}

export interface CollectionFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

const SHA = /^[0-9a-f]{64}$/;

/** True for a non-empty trimmed string of at most `max` characters. */
export const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/** Parses the `files` list of a manifest: safe, unique paths, sizes and hashes within the limits. */
export function parseCollectionFiles(value: unknown, isSafePath: (path: string) => boolean, limits: { files: number; fileBytes: number; totalBytes: number }): CollectionFile[] {
  const bad = (detail: string) => new CollectionPackError('bad_manifest', detail);
  if (!Array.isArray(value) || value.length === 0 || value.length > limits.files) throw bad('files');
  const files: CollectionFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const f of value as unknown[]) {
    const e = f as Record<string, unknown> | null;
    if (!e || typeof e.path !== 'string' || !isSafePath(e.path)) throw new CollectionPackError('bad_path', typeof e?.path === 'string' ? e.path.slice(0, 200) : 'file');
    if (seen.has(e.path.toLowerCase())) throw bad(`duplicate ${e.path}`);
    if (typeof e.bytes !== 'number' || !Number.isInteger(e.bytes) || e.bytes < 0 || e.bytes > limits.fileBytes) throw bad(`size of ${e.path}`);
    if (typeof e.sha256 !== 'string' || !SHA.test(e.sha256)) throw bad(`sha256 of ${e.path}`);
    total += e.bytes;
    if (total > limits.totalBytes) throw new CollectionPackError('too_large', 'pack');
    seen.add(e.path.toLowerCase());
    files.push({ path: e.path, bytes: e.bytes, sha256: e.sha256 });
  }
  return files;
}

/**
 * Checks a whole collection pack archive and returns its parsed manifest. `parse`
 * checks the type's own fields (format, games) and the files list. Throws
 * `CollectionPackError`.
 */
export async function validateCollectionPack<M extends { readonly files: readonly CollectionFile[] }>(
  archive: Uint8Array,
  sha256: Sha256,
  limits: ZipLimits,
  parse: (json: unknown) => M,
): Promise<M> {
  try {
    const entries = listZip(archive, limits).filter((e) => !e.directory);
    const byPath = new Map(entries.map((e) => [e.name, e]));
    const manifestEntry = byPath.get('pack.json');
    if (!manifestEntry) throw new CollectionPackError('not_a_pack', 'pack.json');
    if (manifestEntry.size > 4 * 1024 * 1024) throw new CollectionPackError('bad_manifest', 'too large');
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readZipEntry(archive, manifestEntry)));
    } catch (error) {
      if (error instanceof ZipError) throw error;
      throw new CollectionPackError('bad_manifest', 'not JSON');
    }
    const manifest = parse(json);
    const listed = new Set(manifest.files.map((f) => f.path));
    for (const name of byPath.keys()) if (name !== 'pack.json' && !listed.has(name)) throw new CollectionPackError('extra_file', name);
    for (const file of manifest.files) {
      const entry = byPath.get(file.path);
      if (!entry) throw new CollectionPackError('missing_file', file.path);
      const bytes = await readZipEntry(archive, entry);
      if (bytes.byteLength !== file.bytes || (await sha256(bytes)) !== file.sha256) throw new CollectionPackError('checksum', file.path);
    }
    return manifest;
  } catch (error) {
    if (error instanceof CollectionPackError) throw error;
    if (error instanceof ZipError) throw new CollectionPackError(error.code === 'too_large' || error.code === 'too_many_files' ? 'too_large' : 'bad_zip', error.code);
    throw error;
  }
}

/** The bytes of one file of a checked pack archive, or null when it is not there. */
export async function readCollectionFile(archive: Uint8Array, path: string, limits: ZipLimits): Promise<Uint8Array | null> {
  const entry = listZip(archive, limits).find((e) => !e.directory && e.name === path);
  return entry ? readZipEntry(archive, entry) : null;
}

/** Every file under `dir` of a checked pack archive, relative to `dir`. */
export async function readCollectionFolder(archive: Uint8Array, dir: string, limits: ZipLimits): Promise<{ path: string; contents: Uint8Array }[]> {
  const prefix = dir === '' ? '' : `${dir}/`;
  const out: { path: string; contents: Uint8Array }[] = [];
  for (const entry of listZip(archive, limits)) {
    if (entry.directory || entry.name === 'pack.json' || !entry.name.startsWith(prefix)) continue;
    out.push({ path: entry.name.slice(prefix.length), contents: await readZipEntry(archive, entry) });
  }
  return out;
}
