/**
 * A pack type (#160): what one game's pack holds and how its files are chosen.
 * A pack is data only: a `.zip` with `pack.json` (the format, the content id,
 * version and title, every file with its size and SHA-256) and the files it
 * lists. A type says which files of a game folder go in, which must be there,
 * how big they may be and what their bytes must look like. `buildPack` reads
 * nothing else, so a new game's pack is one `registerPackType` call.
 */

export interface PackLimits {
  /** Files in the pack, `pack.json` included. */
  readonly files: number;
  readonly fileBytes: number;
  readonly totalBytes: number;
}

export interface PackContentDefaults {
  readonly id: string;
  readonly title: string;
  readonly version: string;
}

export interface PackType {
  /** The pack type id, also the id of the game that plays it. */
  readonly id: string;
  /** `pack.json`'s `format`. */
  readonly format: string;
  /** `pack.json`'s `kind` for a pack built from the owner's files. */
  readonly kind: string;
  /** File extensions a pack may hold, lowercase, without the dot. */
  readonly allowedExtensions: readonly string[];
  readonly limits: PackLimits;
  /** Files every copy of the game has: one missing means the wrong folder was given. */
  readonly landmarks: readonly string[];
  /** Files the game needs to start. */
  readonly requiredFiles: readonly string[];
  /** The content id, title and version when the caller gives none. */
  readonly defaults: PackContentDefaults;
  /** Whether a source file goes in the pack (a skipped file is reported, never an error). */
  select(path: string): boolean;
  /** Whether a selected path is one the game accepts (characters, depth, folder). */
  isSafePath(path: string): boolean;
  /** Whether `listed` provides `required` (for example the same sound in another format). Default: listed exactly. */
  provides?(listed: ReadonlySet<string>, required: string): boolean;
  /** A reason the bytes are not what the path's extension says, or `null`. Default: no check. */
  checkContent?(path: string, bytes: Uint8Array): string | null;
  /** Fields `pack.json` carries between `kind` and `files` (for example the levels), from the selected paths. */
  describe?(paths: readonly string[]): Record<string, unknown>;
}

/** The extension of a path, lowercase, without the dot ('' when there is none). */
export const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};
