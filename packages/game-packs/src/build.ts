/**
 * Building a pack (#160): one function, used by `ludexa retro pack` on the
 * owner's computer and by the server's pack job. It reads the files a source
 * offers, keeps those the pack type selects, checks them and returns the pack
 * (`pack.json` first, then the files, as a plain ZIP), or throws
 * `PackBuildError` with a closed code. Nothing in a source is ever run.
 */
import { allowsExtension, extensionOf, type PackType } from './pack-type.js';
import { listZip, readZipEntry, ZipError, type ZipLimits } from './zip-read.js';
import { writeZip, type DeflateRaw } from './zip-write.js';

export type PackBuildErrorCode =
  /** An option (the content id, title or version) is not one a pack may carry. */
  | 'bad_option'
  /** A landmark file is missing: this is not the game's folder. */
  | 'not_game_files'
  /** A file the game needs to start is missing. */
  | 'missing_required'
  /** A file name the game refuses, a path out of the folder, or a link. */
  | 'bad_path'
  /** A file whose bytes are not what its extension says. */
  | 'bad_type'
  | 'too_many_files'
  /** A file, the files together, or the archive, over a limit. */
  | 'too_large'
  /** An archive entry that inflates far beyond its compressed size. */
  | 'zip_bomb'
  /** Not a ZIP, a damaged one, or one using a feature the reader refuses (encryption, ZIP64). */
  | 'bad_zip';

export class PackBuildError extends Error {
  constructor(
    readonly code: PackBuildErrorCode,
    /** The file or option concerned: a path or a name, never a file's content. */
    readonly detail: string,
    message: string,
  ) {
    super(message);
    this.name = 'PackBuildError';
  }
}

/** A tree of files: paths with forward slashes, relative to the folder that holds the game's files. */
export interface PackSource {
  list(): readonly string[];
  read(path: string): Uint8Array;
}

/** What building needs from the platform (Node's `crypto` and `zlib` in `@ludexa/game-packs/node`). */
export interface PackTools {
  sha256Hex(data: Uint8Array): string;
  deflateRaw: DeflateRaw;
}

export interface PackBuildOptions {
  readonly id?: string;
  readonly title?: string;
  readonly version?: string;
  /**
   * Refuse a pack missing a file the game needs (default `true`). The CLI turns
   * it off to keep its #145 behaviour: there the device's importer judges.
   */
  readonly checkRequired?: boolean;
}

export interface PackFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface BuiltPack {
  readonly manifest: { readonly format: string; readonly contentPackId: string; readonly contentVersion: string; readonly title: string; readonly kind: string; readonly files: readonly PackFile[]; readonly [field: string]: unknown };
  readonly zip: Uint8Array;
  /** Source files left out (another type, or a folder the game does not use). */
  readonly skipped: readonly string[];
}

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;

/** Builds the pack; throws `PackBuildError`. */
export function buildPack(source: PackSource, type: PackType, tools: PackTools, options: PackBuildOptions = {}): BuiltPack {
  const id = options.id ?? type.defaults.id;
  if (!ID.test(id)) throw new PackBuildError('bad_option', 'id', `--id must be lowercase letters, digits, ".", "_" or "-" (got "${id}").`);
  const title = (options.title ?? type.defaults.title).trim();
  if (title === '' || title.length > 120) throw new PackBuildError('bad_option', 'title', '--title must be 1 to 120 characters.');
  const version = options.version ?? type.defaults.version;
  if (!VERSION.test(version)) throw new PackBuildError('bad_option', 'version', '--version must be 1 to 32 letters, digits, ".", "+" or "-".');

  const all = source.list();
  for (const landmark of type.landmarks) {
    if (!all.includes(landmark)) {
      throw new PackBuildError('not_game_files', landmark, `${landmark} is missing. This doesn't look like the game's files: give the folder that contains them.`);
    }
  }
  const skipped: string[] = [];
  const paths = all.filter((path) => {
    const keep = type.select(path) && allowsExtension(type, extensionOf(path));
    if (!keep) skipped.push(path);
    return keep;
  });
  for (const path of paths) {
    if (!type.isSafePath(path)) throw new PackBuildError('bad_path', path, `${path}: a file name the game refuses (letters, digits, ".", "_" and "-" only, at most 4 folders deep).`);
  }
  const selectionProblem = type.checkSelection?.(paths) ?? null;
  if (selectionProblem !== null) throw new PackBuildError('not_game_files', 'program', selectionProblem);
  if (paths.length + 1 > type.limits.files) throw new PackBuildError('too_many_files', String(paths.length), `${paths.length} files: more than the game accepts (${type.limits.files}).`);
  if (options.checkRequired !== false) {
    const listed = new Set(paths);
    const provides = type.provides ?? ((set: ReadonlySet<string>, path: string) => set.has(path));
    for (const required of type.requiredFiles) {
      if (!provides(listed, required)) throw new PackBuildError('missing_required', required, `${required} is missing: the game needs it to start.`);
    }
  }

  let total = 0;
  const entries: { path: string; data: Uint8Array }[] = [];
  const files = paths.map((path) => {
    const data = source.read(path);
    if (data.byteLength > type.limits.fileBytes) throw new PackBuildError('too_large', path, `${path} is ${data.byteLength} bytes: over the game's ${type.limits.fileBytes}-byte limit per file.`);
    total += data.byteLength;
    if (total > type.limits.totalBytes) throw new PackBuildError('too_large', 'pack', `The files add up to more than the game's ${type.limits.totalBytes}-byte limit.`);
    const problem = type.checkContent?.(path, data) ?? null;
    if (problem !== null) throw new PackBuildError('bad_type', path, `${path} isn't the kind of file its name says (${problem}).`);
    entries.push({ path, data });
    return { path, bytes: data.byteLength, sha256: tools.sha256Hex(data) };
  });

  const manifest = { format: type.format, contentPackId: id, contentVersion: version, title, kind: type.kind, ...(type.describe?.(paths) ?? {}), files };
  const json = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, zip: writeZip([{ path: 'pack.json', data: json }, ...entries], tools.deflateRaw), skipped };
}

/** Limits on an archive given as a source: a whole downloaded folder, so wider than a pack's. */
export const SOURCE_ARCHIVE_LIMITS: ZipLimits = {
  maxArchiveBytes: 512 * 1024 * 1024,
  maxEntries: 20000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxRatio: 200,
};

const junk = (name: string) => name.startsWith('__MACOSX/') || name.split('/').some((part) => part.startsWith('.'));

/**
 * A source from a `.zip` of the game's folder: a pack made by the CLI, the
 * folder zipped, or a repository download (`<name>-main/assets/…`). The root is
 * the folder holding the type's first landmark. Only the files the type selects
 * are inflated, and the archive reader's limits apply first.
 */
export async function sourceFromZip(archive: Uint8Array, type: PackType, limits: ZipLimits = SOURCE_ARCHIVE_LIMITS): Promise<PackSource> {
  try {
    const entries = listZip(archive, limits).filter((e) => !e.directory && !junk(e.name));
    const landmark = type.landmarks[0];
    const anchor = landmark === undefined ? undefined : entries.map((e) => e.name).filter((n) => n === landmark || n.endsWith(`/${landmark}`)).sort((a, b) => a.length - b.length)[0];
    const root = anchor === undefined ? '' : anchor.slice(0, anchor.length - landmark!.length);
    const inRoot = entries.filter((e) => e.name.startsWith(root));
    const paths = inRoot.map((e) => e.name.slice(root.length)).sort();
    const bytes = new Map<string, Uint8Array>();
    for (const entry of inRoot) {
      const path = entry.name.slice(root.length);
      if (type.select(path) && allowsExtension(type, extensionOf(path))) bytes.set(path, await readZipEntry(archive, entry));
    }
    return { list: () => paths, read: (path) => bytes.get(path) ?? new Uint8Array(0) };
  } catch (error) {
    if (!(error instanceof ZipError)) throw error;
    const codes: Partial<Record<ZipError['code'], PackBuildErrorCode>> = { bomb: 'zip_bomb', unsafe_path: 'bad_path', too_large: 'too_large', too_many_files: 'too_many_files' };
    const code = codes[error.code] ?? 'bad_zip';
    throw new PackBuildError(code, error.detail, `The archive was refused (${error.code}: ${error.detail}).`);
  }
}
