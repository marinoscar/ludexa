/**
 * The DOS games pack (E05.4, #172; decision docs/decisions/more-classic-games.md).
 *
 * One pack holds a collection: every folder that directly contains a DOS
 * program (`.exe`, `.com` or `.bat`) is one game, and the shallowest such folder
 * wins (a game's own subfolders belong to it). The pack records each game's
 * folder, title and the program it starts with; the device plays them in the
 * DOS emulator. A file in the pack is data for the emulator: nothing in it is
 * ever run outside the emulator, on the server or on the device.
 *
 * Pure TypeScript: used by the server's build (through the pack type) and by
 * the game on the device (the manifest check and the archive check).
 */
import type { PackType } from './pack-type.js';
import { webCryptoSha256, type Sha256 } from './manifest.js';
import { listZip, readZipEntry, ZipError, type ZipLimits } from './zip-read.js';

export const DOS_PACK_FORMAT = 'ludexa-dos-pack/1';

export const DOS_PACK_LIMITS = {
  files: 4000,
  fileBytes: 64 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
  games: 200,
} as const;

/** The archive limits the device checks a downloaded DOS pack against. */
export const DOS_ARCHIVE_LIMITS: ZipLimits = {
  maxArchiveBytes: DOS_PACK_LIMITS.totalBytes + 16 * 1024 * 1024,
  maxEntries: DOS_PACK_LIMITS.files + 1,
  maxEntryBytes: DOS_PACK_LIMITS.fileBytes,
  maxTotalBytes: DOS_PACK_LIMITS.totalBytes + 1024 * 1024,
  maxRatio: 200,
};

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._()&!'+-]{0,63}$/;
const EXECUTABLE = /\.(exe|com|bat)$/i;
/** Programs that set a game up rather than start it: chosen only when nothing else is there. */
const HELPER = /^(install|setup|setsound|sound|soundset|config|configur|uninst|uninstall|readme|catalog|order|register|pkunzip|unzip|cwsdpmi|dos4gw|go32|deice|lha)\b/i;

/** True for a path a DOS pack may hold: at most 8 folders deep, plain names. */
export function isSafeDosPath(path: string): boolean {
  if (path.length === 0 || path.length > 400) return false;
  const parts = path.split('/');
  if (parts.length > 9) return false;
  return parts.every((part) => SEGMENT.test(part) && !/[ .]$/.test(part));
}

export interface DosGame {
  /** Unique in the pack: lowercase letters, digits and "-". */
  readonly id: string;
  readonly title: string;
  /** The game's folder in the pack ("" for files at the top). */
  readonly dir: string;
  /** The program DOS starts, a file directly in `dir`. */
  readonly start: string;
}

const base = (name: string) => name.slice(0, name.lastIndexOf('.') === -1 ? name.length : name.lastIndexOf('.')).toLowerCase();
const rank = (name: string) => ({ exe: 0, com: 1, bat: 2 })[name.slice(name.lastIndexOf('.') + 1).toLowerCase() as 'exe' | 'com' | 'bat'];

function pickStart(dir: string, programs: readonly string[]): string {
  const folder = (dir.split('/').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const byFolder = [...programs].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).find((p) => base(p).replace(/[^a-z0-9]/g, '') === folder && folder !== '');
  if (byFolder) return byFolder;
  const main = programs.filter((p) => !HELPER.test(p));
  const pool = main.length > 0 ? main : programs;
  return [...pool].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0]!;
}

function titleOf(dir: string, fallback: string): string {
  const last = dir.split('/').pop() ?? '';
  const words = last.replace(/[_-]+/g, ' ').trim();
  if (words === '') return fallback;
  const odd = words === words.toLowerCase() || words === words.toUpperCase();
  return odd ? words.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : words;
}

/** The games in a pack's file list, in folder order. */
export function findDosGames(paths: readonly string[], fallbackTitle = 'DOS game'): DosGame[] {
  const programsByDir = new Map<string, string[]>();
  for (const path of paths) {
    if (!EXECUTABLE.test(path)) continue;
    const cut = path.lastIndexOf('/');
    const dir = cut === -1 ? '' : path.slice(0, cut);
    const name = path.slice(cut + 1);
    programsByDir.set(dir, [...(programsByDir.get(dir) ?? []), name]);
  }
  const dirs = [...programsByDir.keys()].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  const chosen: string[] = [];
  for (const dir of dirs) {
    if (chosen.some((outer) => outer === '' || dir.startsWith(`${outer}/`))) continue;
    chosen.push(dir);
  }
  const used = new Set<string>();
  return chosen
    .sort((a, b) => a.localeCompare(b))
    .slice(0, DOS_PACK_LIMITS.games)
    .map((dir) => {
      const title = titleOf(dir, fallbackTitle);
      const stem = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game';
      let id = stem.slice(0, 48);
      for (let n = 2; used.has(id); n += 1) id = `${stem.slice(0, 44)}-${n}`;
      used.add(id);
      return { id, title, dir, start: pickStart(dir, programsByDir.get(dir)!) };
    });
}

export const dosGamesPackType: PackType = {
  id: 'dos-games',
  format: DOS_PACK_FORMAT,
  kind: 'collection',
  allowedExtensions: ['*'],
  limits: { files: DOS_PACK_LIMITS.files, fileBytes: DOS_PACK_LIMITS.fileBytes, totalBytes: DOS_PACK_LIMITS.totalBytes },
  landmarks: [],
  requiredFiles: [],
  defaults: { id: 'dos-games', title: 'DOS Games', version: '1.0.0' },
  select: (path) => !path.split('/').some((part) => part.startsWith('.')),
  isSafePath: isSafeDosPath,
  checkSelection: (paths) => (findDosGames(paths).length === 0 ? 'No DOS program (.exe, .com or .bat) is in these files: give a folder with at least one game in it.' : null),
  describe: (paths) => ({ games: findDosGames(paths) }),
  validateBuilt: async (archive) => {
    await validateDosPack(archive, webCryptoSha256);
  },
};

export interface DosPackFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface DosPackManifest {
  readonly format: typeof DOS_PACK_FORMAT;
  readonly contentPackId: string;
  readonly contentVersion: string;
  readonly title: string;
  readonly games: readonly DosGame[];
  readonly files: readonly DosPackFile[];
}

export type DosPackErrorCode = 'not_a_pack' | 'bad_manifest' | 'bad_path' | 'missing_file' | 'extra_file' | 'checksum' | 'bad_zip' | 'too_large';

export class DosPackError extends Error {
  constructor(
    readonly code: DosPackErrorCode,
    /** A path or a field, never a file's content. */
    readonly detail: string,
  ) {
    super(`DOS pack refused: ${code} (${detail})`);
    this.name = 'DosPackError';
  }
}

const SHA = /^[0-9a-f]{64}$/;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/** Checks a DOS pack's `pack.json`; throws `DosPackError`. */
export function parseDosPackManifest(value: unknown): DosPackManifest {
  const bad = (detail: string) => new DosPackError('bad_manifest', detail);
  if (typeof value !== 'object' || value === null) throw bad('not an object');
  const m = value as Record<string, unknown>;
  if (m.format !== DOS_PACK_FORMAT) throw bad('format');
  if (!text(m.contentPackId, 64) || !text(m.contentVersion, 32) || !text(m.title, 120)) throw bad('identity');
  if (!Array.isArray(m.files) || m.files.length === 0 || m.files.length > DOS_PACK_LIMITS.files) throw bad('files');
  const files: DosPackFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const f of m.files as unknown[]) {
    const e = f as Record<string, unknown> | null;
    if (!e || typeof e.path !== 'string' || !isSafeDosPath(e.path)) throw new DosPackError('bad_path', typeof e?.path === 'string' ? e.path : 'file');
    if (seen.has(e.path.toLowerCase())) throw bad(`duplicate ${e.path}`);
    if (typeof e.bytes !== 'number' || !Number.isInteger(e.bytes) || e.bytes < 0 || e.bytes > DOS_PACK_LIMITS.fileBytes) throw bad(`size of ${e.path}`);
    if (typeof e.sha256 !== 'string' || !SHA.test(e.sha256)) throw bad(`sha256 of ${e.path}`);
    total += e.bytes;
    if (total > DOS_PACK_LIMITS.totalBytes) throw new DosPackError('too_large', 'pack');
    seen.add(e.path.toLowerCase());
    files.push({ path: e.path, bytes: e.bytes, sha256: e.sha256 });
  }
  if (!Array.isArray(m.games) || m.games.length === 0 || m.games.length > DOS_PACK_LIMITS.games) throw bad('games');
  const ids = new Set<string>();
  const games = (m.games as unknown[]).map((g) => {
    const e = g as Record<string, unknown> | null;
    if (!e || typeof e.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(e.id) || ids.has(e.id)) throw bad('game id');
    if (!text(e.title, 120) || typeof e.dir !== 'string' || typeof e.start !== 'string' || !EXECUTABLE.test(e.start) || e.start.includes('/')) throw bad(`game ${e.id}`);
    if (e.dir !== '' && !isSafeDosPath(e.dir)) throw new DosPackError('bad_path', e.dir);
    const startPath = e.dir === '' ? e.start : `${e.dir}/${e.start}`;
    if (!seen.has(startPath.toLowerCase())) throw new DosPackError('missing_file', startPath);
    ids.add(e.id);
    return { id: e.id, title: e.title.trim(), dir: e.dir, start: e.start };
  });
  return { format: DOS_PACK_FORMAT, contentPackId: m.contentPackId, contentVersion: m.contentVersion, title: m.title.trim(), games, files };
}

/**
 * Checks a whole DOS pack archive the way the device receives it: a strict ZIP
 * with `pack.json`, every listed file present with its size and sha256, and no
 * file the manifest does not list. Throws `DosPackError`.
 */
export async function validateDosPack(archive: Uint8Array, sha256: Sha256, limits: ZipLimits = DOS_ARCHIVE_LIMITS): Promise<DosPackManifest> {
  try {
    const entries = listZip(archive, limits).filter((e) => !e.directory);
    const byPath = new Map(entries.map((e) => [e.name, e]));
    const manifestEntry = byPath.get('pack.json');
    if (!manifestEntry) throw new DosPackError('not_a_pack', 'pack.json');
    if (manifestEntry.size > 4 * 1024 * 1024) throw new DosPackError('bad_manifest', 'too large');
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readZipEntry(archive, manifestEntry)));
    } catch (error) {
      if (error instanceof ZipError) throw error;
      throw new DosPackError('bad_manifest', 'not JSON');
    }
    const manifest = parseDosPackManifest(json);
    const listed = new Set(manifest.files.map((f) => f.path));
    for (const name of byPath.keys()) if (name !== 'pack.json' && !listed.has(name)) throw new DosPackError('extra_file', name);
    for (const file of manifest.files) {
      const entry = byPath.get(file.path);
      if (!entry) throw new DosPackError('missing_file', file.path);
      const bytes = await readZipEntry(archive, entry);
      if (bytes.byteLength !== file.bytes || (await sha256(bytes)) !== file.sha256) throw new DosPackError('checksum', file.path);
    }
    return manifest;
  } catch (error) {
    if (error instanceof DosPackError) throw error;
    if (error instanceof ZipError) throw new DosPackError(error.code === 'too_large' || error.code === 'too_many_files' ? 'too_large' : 'bad_zip', error.code);
    throw error;
  }
}

/** The files of one game, relative to its folder, read from a checked pack archive. */
export async function readDosGameFiles(archive: Uint8Array, game: DosGame, limits: ZipLimits = DOS_ARCHIVE_LIMITS): Promise<{ path: string; contents: Uint8Array }[]> {
  const prefix = game.dir === '' ? '' : `${game.dir}/`;
  const out: { path: string; contents: Uint8Array }[] = [];
  for (const entry of listZip(archive, limits)) {
    if (entry.directory || entry.name === 'pack.json' || !entry.name.startsWith(prefix)) continue;
    out.push({ path: entry.name.slice(prefix.length), contents: await readZipEntry(archive, entry) });
  }
  return out;
}
