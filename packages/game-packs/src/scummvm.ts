/**
 * The ScummVM pack (E05.3, #171; decision docs/decisions/more-classic-games.md).
 *
 * One pack holds one or more point-and-click adventures for ScummVM, each in its own
 * folder: for example the freeware Lure of the Temptress, Beneath a Steel Sky, Flight
 * of the Amazon Queen and Drascula from downloads.scummvm.org, or the owner's own
 * copies. A game is found by a file every copy of it has (its landmark); its files are
 * every file in that folder and below it. Manuals and other documents are skipped. A
 * file in the pack is data for ScummVM: nothing in it is ever run outside it, on the
 * server or on the device, and ScummVM itself confirms the game when it starts.
 *
 * Pure TypeScript: used by the server's build (through the pack type) and by the
 * game on the device (the manifest check and the archive check).
 */
import { CollectionPackError, isText, parseCollectionFiles, validateCollectionPack, type CollectionFile } from './collection.js';
import type { PackType } from './pack-type.js';
import { webCryptoSha256, type Sha256 } from './manifest.js';
import type { ZipLimits } from './zip-read.js';

export const SCUMMVM_PACK_FORMAT = 'ludexa-scummvm-pack/1';

export const SCUMMVM_PACK_LIMITS = {
  files: 600,
  fileBytes: 160 * 1024 * 1024,
  totalBytes: 640 * 1024 * 1024,
} as const;

/** The archive limits the device checks a downloaded ScummVM pack against. */
export const SCUMMVM_ARCHIVE_LIMITS: ZipLimits = {
  maxArchiveBytes: SCUMMVM_PACK_LIMITS.totalBytes + 4 * 1024 * 1024,
  maxEntries: SCUMMVM_PACK_LIMITS.files + 64,
  maxEntryBytes: SCUMMVM_PACK_LIMITS.fileBytes,
  maxTotalBytes: SCUMMVM_PACK_LIMITS.totalBytes + 4 * 1024 * 1024,
  maxRatio: 200,
};

/**
 * The adventures Ludexa's ScummVM build plays (its engines: lure, sky, queen, drascula),
 * by the files every copy of each has (lowercase; all of a set must be in one folder).
 */
export const SCUMMVM_GAMES: readonly { readonly id: string; readonly title: string; readonly landmarks: readonly (readonly string[])[] }[] = [
  { id: 'lure', title: 'Lure of the Temptress', landmarks: [['disk1.vga'], ['disk1.ega']] },
  { id: 'sky', title: 'Beneath a Steel Sky', landmarks: [['sky.dnr', 'sky.dsk']] },
  { id: 'queen', title: 'Flight of the Amazon Queen', landmarks: [['queen.1'], ['queen.1c']] },
  { id: 'drascula', title: 'Drascula: The Vampire Strikes Back', landmarks: [['packet.001']] },
];

/** Documents, not game data: skipped (reported), never in a pack. */
const SKIPPED_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'rtf', 'htm', 'html', 'url', 'lnk', 'ds_store']);
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._()&!'+,-]{0,95}$/;

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).toLowerCase();
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const extOf = (path: string) => {
  const name = nameOf(path);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1);
};

/** True for a path a ScummVM pack may hold: at most 5 folders deep, plain names, not a document. */
export function isSafeScummvmPath(path: string): boolean {
  if (path.length === 0 || path.length > 400) return false;
  const parts = path.split('/');
  if (parts.length > 6) return false;
  return parts.every((part) => SEGMENT.test(part) && !/[ .]$/.test(part)) && !SKIPPED_EXTENSIONS.has(extOf(path));
}

export interface ScummvmGame {
  /** ScummVM's id for the game, unique in the pack. */
  readonly id: string;
  readonly title: string;
  /** The game's folder in the pack ('' for the pack's top). */
  readonly dir: string;
}

/** Whether `path` is in the folder `dir` or below it. */
export const inGameDir = (path: string, dir: string): boolean => dir === '' || path.startsWith(`${dir}/`);

/** The games in a pack's file list: one per known game whose landmark files are in one folder (the shallowest folder wins). */
export function findScummvmGames(paths: readonly string[]): ScummvmGame[] {
  const byDir = new Map<string, Set<string>>();
  for (const path of paths) {
    const dir = dirOf(path);
    if (!byDir.has(dir)) byDir.set(dir, new Set());
    byDir.get(dir)!.add(nameOf(path));
  }
  const dirs = [...byDir.keys()].sort((a, b) => (a === '' ? 0 : a.split('/').length) - (b === '' ? 0 : b.split('/').length) || a.localeCompare(b));
  const found: ScummvmGame[] = [];
  for (const game of SCUMMVM_GAMES) {
    const dir = dirs.find((d) => game.landmarks.some((set) => set.every((file) => byDir.get(d)!.has(file))));
    if (dir !== undefined) found.push({ id: game.id, title: game.title, dir });
  }
  return found;
}

/** A reason the games' folders overlap (one inside another's), or null: each game's files must be its own. */
function overlapProblem(games: readonly ScummvmGame[]): string | null {
  for (const a of games) {
    for (const b of games) {
      if (a === b) continue;
      if (a.dir === b.dir) return `${a.title} and ${b.title} are in the same folder: put each game in its own folder.`;
      if (a.dir === '' || b.dir.startsWith(`${a.dir}/`)) return `${b.title} is inside ${a.title}'s folder: put each game in its own folder.`;
    }
  }
  return null;
}

export const scummvmPackType: PackType = {
  id: 'scummvm',
  format: SCUMMVM_PACK_FORMAT,
  kind: 'collection',
  allowedExtensions: ['*'],
  limits: { files: SCUMMVM_PACK_LIMITS.files, fileBytes: SCUMMVM_PACK_LIMITS.fileBytes, totalBytes: SCUMMVM_PACK_LIMITS.totalBytes },
  landmarks: [],
  requiredFiles: [],
  defaults: { id: 'scummvm', title: 'Classic Adventures', version: '1.0.0' },
  // Hidden files and documents stay out; the rest is the games' data.
  select: (path) => !path.split('/').some((part) => part.startsWith('.')) && !SKIPPED_EXTENSIONS.has(extOf(path)),
  isSafePath: isSafeScummvmPath,
  checkSelection: (paths) => {
    const games = findScummvmGames(paths);
    if (games.length === 0) return 'No adventure Ludexa can play is in these files: give the folder of Lure of the Temptress, Beneath a Steel Sky, Flight of the Amazon Queen or Drascula.';
    const outside = paths.find((p) => !games.some((g) => inGameDir(p, g.dir)));
    if (outside) return `${outside} is not in a game's folder: give only the games' folders.`;
    return overlapProblem(games);
  },
  describe: (paths) => ({ games: findScummvmGames(paths) }),
  validateBuilt: async (archive) => {
    await validateScummvmPack(archive, webCryptoSha256);
  },
};

export interface ScummvmPackManifest {
  readonly format: typeof SCUMMVM_PACK_FORMAT;
  readonly contentPackId: string;
  readonly contentVersion: string;
  readonly title: string;
  readonly games: readonly ScummvmGame[];
  readonly files: readonly CollectionFile[];
}

const KNOWN = new Map(SCUMMVM_GAMES.map((g) => [g.id, g]));

/** Checks a ScummVM pack's `pack.json`; throws `CollectionPackError`. */
export function parseScummvmPackManifest(value: unknown): ScummvmPackManifest {
  const bad = (detail: string) => new CollectionPackError('bad_manifest', detail);
  if (typeof value !== 'object' || value === null) throw bad('not an object');
  const m = value as Record<string, unknown>;
  if (m.format !== SCUMMVM_PACK_FORMAT) throw bad('format');
  if (!isText(m.contentPackId, 64) || !isText(m.contentVersion, 32) || !isText(m.title, 120)) throw bad('identity');
  const files = parseCollectionFiles(m.files, isSafeScummvmPath, SCUMMVM_PACK_LIMITS);
  if (!Array.isArray(m.games) || m.games.length === 0 || m.games.length > SCUMMVM_GAMES.length) throw bad('games');
  const ids = new Set<string>();
  const games = (m.games as unknown[]).map((g) => {
    const e = g as Record<string, unknown> | null;
    if (!e || typeof e.id !== 'string' || typeof e.dir !== 'string' || !isText(e.title, 120)) throw bad('game');
    const known = KNOWN.get(e.id);
    if (!known || ids.has(e.id) || (e.dir !== '' && !e.dir.split('/').every((part) => SEGMENT.test(part)))) throw bad(`game ${e.id}`);
    const dir = e.dir;
    const own = files.filter((f) => inGameDir(f.path, dir));
    if (!known.landmarks.some((set) => set.every((name) => own.some((f) => dirOf(f.path) === dir && nameOf(f.path) === name)))) throw new CollectionPackError('missing_file', `${dir === '' ? '' : `${dir}/`}${known.landmarks[0]![0]}`);
    ids.add(e.id);
    return { id: e.id, title: e.title.trim(), dir };
  });
  const problem = overlapProblem(games);
  if (problem) throw bad('games overlap');
  return { format: SCUMMVM_PACK_FORMAT, contentPackId: m.contentPackId, contentVersion: m.contentVersion, title: m.title.trim(), games, files };
}

/** Checks a whole ScummVM pack archive the way the device receives it. Throws `CollectionPackError`. */
export function validateScummvmPack(archive: Uint8Array, sha256: Sha256, limits: ZipLimits = SCUMMVM_ARCHIVE_LIMITS): Promise<ScummvmPackManifest> {
  return validateCollectionPack(archive, sha256, limits, parseScummvmPackManifest);
}
