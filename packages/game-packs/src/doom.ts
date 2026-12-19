/**
 * The DOOM-engine pack (E05.2, #170; decision docs/decisions/more-classic-games.md).
 *
 * One pack holds one or more complete games for the DOOM engine (Chocolate Doom):
 * IWAD files such as Freedoom's `freedoom1.wad` and `freedoom2.wad`, or the owner's
 * own `doom2.wad`. The engine knows a game by its file name, so only the names it
 * recognises go in; every other file (manuals, notes, add-ons) is reported as
 * skipped. A file in the pack is data for the engine: nothing in it is ever run
 * outside it, on the server or on the device.
 *
 * Pure TypeScript: used by the server's build (through the pack type) and by the
 * game on the device (the manifest check and the archive check).
 */
import { CollectionPackError, isText, parseCollectionFiles, validateCollectionPack, type CollectionFile } from './collection.js';
import type { PackType } from './pack-type.js';
import { webCryptoSha256, type Sha256 } from './manifest.js';
import type { ZipLimits } from './zip-read.js';

export const DOOM_PACK_FORMAT = 'ludexa-doom-pack/1';

export const DOOM_PACK_LIMITS = {
  files: 16,
  fileBytes: 96 * 1024 * 1024,
  totalBytes: 320 * 1024 * 1024,
} as const;

/** The archive limits the device checks a downloaded DOOM pack against (WADs barely compress). */
export const DOOM_ARCHIVE_LIMITS: ZipLimits = {
  maxArchiveBytes: DOOM_PACK_LIMITS.totalBytes + 1024 * 1024,
  maxEntries: DOOM_PACK_LIMITS.files + 1,
  maxEntryBytes: DOOM_PACK_LIMITS.fileBytes,
  maxTotalBytes: DOOM_PACK_LIMITS.totalBytes + 1024 * 1024,
  maxRatio: 200,
};

/**
 * The complete games the engine plays, by file name (Chocolate Doom's `d_iwad.c`),
 * in the order a pack lists them. Heretic, Hexen and Strife need other engines.
 */
export const DOOM_GAMES: readonly { readonly file: string; readonly title: string }[] = [
  { file: 'freedoom1.wad', title: 'Freedoom: Phase 1' },
  { file: 'freedoom2.wad', title: 'Freedoom: Phase 2' },
  { file: 'freedm.wad', title: 'FreeDM' },
  { file: 'doom1.wad', title: 'DOOM (shareware)' },
  { file: 'doom.wad', title: 'DOOM' },
  { file: 'doom2.wad', title: 'DOOM II' },
  { file: 'plutonia.wad', title: 'Final DOOM: The Plutonia Experiment' },
  { file: 'tnt.wad', title: 'Final DOOM: TNT: Evilution' },
  { file: 'chex.wad', title: 'Chex Quest' },
  { file: 'hacx.wad', title: 'HACX' },
];

const KNOWN = new Map(DOOM_GAMES.map((g) => [g.file, g.title]));
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._()&!'+-]{0,63}$/;

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

/** True for a path a DOOM pack may hold: a recognised game file, at most 4 folders deep, plain names. */
export function isSafeDoomPath(path: string): boolean {
  if (path.length === 0 || path.length > 300) return false;
  const parts = path.split('/');
  if (parts.length > 5) return false;
  return parts.every((part) => SEGMENT.test(part) && !/[ .]$/.test(part)) && KNOWN.has(nameOf(path));
}

export interface DoomGame {
  /** Unique in the pack: the file name without `.wad`. */
  readonly id: string;
  readonly title: string;
  /** The game file's path in the pack. */
  readonly file: string;
}

/** The games in a pack's file list: one per recognised game file (the shallowest copy of a name wins). */
export function findDoomGames(paths: readonly string[]): DoomGame[] {
  const byName = new Map<string, string>();
  const sorted = [...paths].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  for (const path of sorted) {
    const name = nameOf(path);
    if (KNOWN.has(name) && !byName.has(name)) byName.set(name, path);
  }
  return DOOM_GAMES.filter((g) => byName.has(g.file)).map((g) => ({ id: g.file.slice(0, -4), title: g.title, file: byName.get(g.file)! }));
}

/** An IWAD starts with the four bytes "IWAD"; anything else is not a complete game. */
export function doomContentProblem(path: string, bytes: Uint8Array): string | null {
  const head = String.fromCharCode(...bytes.subarray(0, 4));
  if (head === 'IWAD') return null;
  if (head === 'PWAD') return `${path} is an add-on (PWAD), not a complete game.`;
  return `${path} is not a DOOM game file.`;
}

export const doomPackType: PackType = {
  id: 'doom',
  format: DOOM_PACK_FORMAT,
  kind: 'collection',
  allowedExtensions: ['wad'],
  limits: { files: DOOM_PACK_LIMITS.files, fileBytes: DOOM_PACK_LIMITS.fileBytes, totalBytes: DOOM_PACK_LIMITS.totalBytes },
  landmarks: [],
  requiredFiles: [],
  defaults: { id: 'doom', title: 'Classic Shooter', version: '1.0.0' },
  // Only the shallowest copy of each recognised game file goes in.
  select: (path) => !path.split('/').some((part) => part.startsWith('.')) && KNOWN.has(nameOf(path)),
  isSafePath: isSafeDoomPath,
  checkContent: doomContentProblem,
  checkSelection: (paths) => {
    if (findDoomGames(paths).length === 0) return 'No DOOM game file is in these files: give a complete game such as freedoom1.wad, freedoom2.wad or doom2.wad.';
    const names = paths.map(nameOf);
    const twice = names.find((n, i) => names.indexOf(n) !== i);
    return twice ? `${twice} is in these files more than once: give one copy of each game.` : null;
  },
  describe: (paths) => ({ games: findDoomGames(paths) }),
  validateBuilt: async (archive) => {
    await validateDoomPack(archive, webCryptoSha256);
  },
};

export interface DoomPackManifest {
  readonly format: typeof DOOM_PACK_FORMAT;
  readonly contentPackId: string;
  readonly contentVersion: string;
  readonly title: string;
  readonly games: readonly DoomGame[];
  readonly files: readonly CollectionFile[];
}

/** Checks a DOOM pack's `pack.json`; throws `CollectionPackError`. */
export function parseDoomPackManifest(value: unknown): DoomPackManifest {
  const bad = (detail: string) => new CollectionPackError('bad_manifest', detail);
  if (typeof value !== 'object' || value === null) throw bad('not an object');
  const m = value as Record<string, unknown>;
  if (m.format !== DOOM_PACK_FORMAT) throw bad('format');
  if (!isText(m.contentPackId, 64) || !isText(m.contentVersion, 32) || !isText(m.title, 120)) throw bad('identity');
  const files = parseCollectionFiles(m.files, isSafeDoomPath, DOOM_PACK_LIMITS);
  const listed = new Set(files.map((f) => f.path));
  if (!Array.isArray(m.games) || m.games.length === 0 || m.games.length > DOOM_GAMES.length) throw bad('games');
  const ids = new Set<string>();
  const games = (m.games as unknown[]).map((g) => {
    const e = g as Record<string, unknown> | null;
    if (!e || typeof e.id !== 'string' || typeof e.file !== 'string' || !isText(e.title, 120)) throw bad('game');
    const known = KNOWN.get(nameOf(e.file));
    if (!known || e.id !== nameOf(e.file).slice(0, -4) || ids.has(e.id)) throw bad(`game ${e.id}`);
    if (!listed.has(e.file)) throw new CollectionPackError('missing_file', e.file);
    ids.add(e.id);
    return { id: e.id, title: e.title.trim(), file: e.file };
  });
  return { format: DOOM_PACK_FORMAT, contentPackId: m.contentPackId, contentVersion: m.contentVersion, title: m.title.trim(), games, files };
}

/** Checks a whole DOOM pack archive the way the device receives it. Throws `CollectionPackError`. */
export function validateDoomPack(archive: Uint8Array, sha256: Sha256, limits: ZipLimits = DOOM_ARCHIVE_LIMITS): Promise<DoomPackManifest> {
  return validateCollectionPack(archive, sha256, limits, parseDoomPackManifest);
}
