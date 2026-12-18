// `ludexa retro pack` (#145): builds the import file for Retro Adventure from the
// owner's own copy of the PrinceJS game files, on the owner's computer.
//
// The engine (PrinceJS, The Unlicense) ships with Ludexa; the original game's
// graphics, levels and sounds do not (games/retro-adventure/THIRD_PARTY.md). The
// game plays them only from a pack the owner imports on their own device
// (Settings → Game files). This command turns a PrinceJS `assets/` folder into
// that pack: a `.zip` with `pack.json` (format `ludexa-retro-pack/1`, every file
// with its size and SHA-256) at its root. It reads local files and writes one
// file. It sends nothing anywhere, and the game's files never enter this
// repository, CI, a server or sync.
//
// The game's importer (games/retro-adventure/src/content/import.ts) is the judge:
// it checks every required file, every hash and every header. This command
// mirrors its limits so a bad folder fails here, with a plain message, instead
// of on the phone.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

import type { CliCommandRegistration } from '@marinoscar/platform-cli/core';

/** The pack format the game reads (`PACK_FORMAT` in the game's `content/manifest.ts`). */
export const PACK_FORMAT = 'ludexa-retro-pack/1';
/** File types a pack may hold (`PACK_EXTENSIONS`). */
export const PACK_EXTENSIONS = new Set(['png', 'json', 'fnt', 'wav', 'ogg', 'mp3']);
/** The importer's limits (`PACK_LIMITS`). */
export const LIMITS = { files: 1000, fileBytes: 16 * 1024 * 1024, totalBytes: 256 * 1024 * 1024, levels: 99 } as const;
/** A pack path the importer accepts (`SAFE_PATH`). */
const SAFE_PATH = /^assets\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}\/){0,3}[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** Upstream folders that are not game content: the web page's own files, and community levels. */
const SKIPPED_FOLDERS = ['assets/web/', 'assets/maps/custom/'];
/** Files every PrinceJS copy has; missing ones mean the wrong folder was given. */
const LANDMARKS = ['assets/maps/level1.json', 'assets/gfx/kid.png'];

export class RetroPackError extends Error {}

export interface RetroPackOptions {
  readonly title?: string;
  readonly id?: string;
  readonly version?: string;
}

export interface RetroPack {
  readonly manifest: {
    format: string;
    contentPackId: string;
    contentVersion: string;
    title: string;
    kind: 'personal';
    levels: { number: number; name: string }[];
    files: { path: string; bytes: number; sha256: string }[];
  };
  readonly zip: Buffer;
  readonly skipped: readonly string[];
}

/** The folder holding `assets/`: the given folder, or its parent when it IS `assets/`. */
export function packRoot(folder: string): string {
  const dir = resolve(folder);
  if (existsSync(join(dir, 'assets')) && statSync(join(dir, 'assets')).isDirectory()) return dir;
  if (basename(dir) === 'assets') return resolve(dir, '..');
  throw new RetroPackError(`No "assets" folder in ${dir}. Give the PrinceJS folder you downloaded, or its "assets" folder.`);
}

/** Every file under `root/assets`, as pack paths (forward slashes), sorted. */
function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const full = join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile()) out.push(relative(root, full).split(sep).join('/'));
    }
  };
  walk(join(root, 'assets'));
  return out.sort();
}

/**
 * Builds the pack from the files under `root/assets` (pure apart from reading
 * them). `read` is injectable for tests.
 */
export function buildRetroPack(
  root: string,
  options: RetroPackOptions = {},
  read: (path: string) => Buffer = (path) => readFileSync(join(root, path)),
  list: (root: string) => string[] = listFiles,
): RetroPack {
  const id = options.id ?? 'prince-of-persia';
  if (!ID.test(id)) throw new RetroPackError(`--id must be lowercase letters, digits, ".", "_" or "-" (got "${id}").`);
  const title = (options.title ?? 'Prince of Persia').trim();
  if (title === '' || title.length > 120) throw new RetroPackError('--title must be 1 to 120 characters.');

  const all = list(root);
  for (const landmark of LANDMARKS) {
    if (!all.includes(landmark)) {
      throw new RetroPackError(`${landmark} is missing. This doesn't look like the PrinceJS game files: give the folder that contains "assets".`);
    }
  }
  const skipped: string[] = [];
  const paths = all.filter((path) => {
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    const keep = !SKIPPED_FOLDERS.some((folder) => path.startsWith(folder)) && PACK_EXTENSIONS.has(ext);
    if (!keep) skipped.push(path);
    return keep;
  });
  for (const path of paths) {
    if (!SAFE_PATH.test(path)) throw new RetroPackError(`${path}: a file name the game refuses (letters, digits, ".", "_" and "-" only, at most 4 folders deep).`);
  }
  if (paths.length + 1 > LIMITS.files) throw new RetroPackError(`${paths.length} files: more than the game accepts (${LIMITS.files}).`);

  const levels = paths
    .map((path) => /^assets\/maps\/level(\d+)\.json$/.exec(path))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => Number(match[1]))
    .filter((n) => n >= 1 && n <= LIMITS.levels)
    .sort((a, b) => a - b)
    .map((number) => ({ number, name: `Level ${number}` }));

  let total = 0;
  const entries: { path: string; data: Buffer }[] = [];
  const files = paths.map((path) => {
    const data = read(path);
    if (data.byteLength > LIMITS.fileBytes) throw new RetroPackError(`${path} is ${data.byteLength} bytes: over the game's ${LIMITS.fileBytes}-byte limit per file.`);
    total += data.byteLength;
    if (total > LIMITS.totalBytes) throw new RetroPackError(`The files add up to more than the game's ${LIMITS.totalBytes}-byte limit.`);
    entries.push({ path, data });
    return { path, bytes: data.byteLength, sha256: createHash('sha256').update(data).digest('hex') };
  });

  const manifest: RetroPack['manifest'] = {
    format: PACK_FORMAT,
    contentPackId: id,
    contentVersion: options.version ?? '1.0.0',
    title,
    kind: 'personal',
    levels,
    files,
  };
  const zip = writeZip([{ path: 'pack.json', data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) }, ...entries]);
  return { manifest, zip, skipped };
}

/** A plain ZIP: text deflated, media stored (already compressed), no ZIP64, no flags but UTF-8 names. */
export function writeZip(items: readonly { path: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { path, data } of items) {
    const name = Buffer.from(path, 'utf8');
    const deflate = /\.(json|fnt)$/i.test(path);
    const body = deflate ? deflateRawSync(data) : data;
    const method = deflate ? 8 : 0;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.byteLength, 18);
    local.writeUInt32LE(data.byteLength, 22);
    local.writeUInt16LE(name.byteLength, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.byteLength, 20);
    central.writeUInt32LE(data.byteLength, 24);
    central.writeUInt16LE(name.byteLength, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.byteLength + name.byteLength + body.byteLength;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(directory.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const MB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** `ludexa retro pack <folder>`. */
export function ludexaRetroCommand(log: (line: string) => void = (line) => process.stderr.write(`${line}\n`)): CliCommandRegistration {
  return (program) => {
    const retro = program.command('retro').description('Retro Adventure: build the import file from your own copy of the game files');
    retro
      .command('pack')
      .description('Build the .zip to import in Retro Adventure (Settings → Game files) from a PrinceJS folder on this computer. Reads local files only; uploads nothing.')
      .argument('<folder>', 'The PrinceJS folder you downloaded, or its "assets" folder')
      .option('--out <file>', 'Where to write the pack', 'prince-of-persia-pack.zip')
      .option('--title <text>', 'The name the game shows for your files', 'Prince of Persia')
      .option('--id <id>', 'The pack id (lowercase letters, digits, ".", "_", "-")', 'prince-of-persia')
      .addHelpText(
        'after',
        '\nExample:\n  git clone https://github.com/oklemenz/PrinceJS\n  ludexa retro pack ./PrinceJS --out ~/prince-of-persia-pack.zip\n\nThen, on each device you play on: Retro Adventure → Settings → Game files → Import, and choose the .zip.\nThe files stay on that device. Use only game files you are entitled to use.',
      )
      .action((folder: string, options: { out: string; title: string; id: string }) => {
        const root = packRoot(folder);
        const pack = buildRetroPack(root, { title: options.title, id: options.id });
        const out = resolve(options.out);
        writeFileSync(out, pack.zip);
        log(`Wrote ${out}`);
        log(`  "${pack.manifest.title}": ${pack.manifest.levels.length} levels, ${pack.manifest.files.length} files, ${MB(pack.zip.byteLength)}`);
        if (pack.skipped.length > 0) log(`  Skipped ${pack.skipped.length} ${pack.skipped.length === 1 ? "file" : "files"} the game does not use (the web page's files, community levels, other types).`);
        log('Import it on each device you play on: Retro Adventure → Settings → Game files → Import.');
        log('Nothing was uploaded. Keep the file to yourself: it holds the original game.');
      });
  };
}
