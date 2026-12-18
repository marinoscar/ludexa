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
//
// Since #160 the building is `@ludexa/game-packs` (the same code the server's
// pack job runs); this file keeps the command and its #145 contract (the same
// bytes for the same folder, the same messages).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { buildPackNode, folderRoot, listFolder, PACK_EXTENSIONS as PACK_EXTENSION_LIST, PACK_FORMAT as FORMAT, PACK_LIMITS, PackBuildError, retroAdventurePackType, writeZip as writePlainZip, nodePackTools } from '@ludexa/game-packs/node';
import type { CliCommandRegistration } from '@marinoscar/platform-cli/core';

/** The pack format the game reads. */
export const PACK_FORMAT = FORMAT;
/** File types a pack may hold. */
export const PACK_EXTENSIONS = new Set<string>(PACK_EXTENSION_LIST);
/** The importer's limits. */
export const LIMITS = PACK_LIMITS;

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
  const root = folderRoot(folder, 'assets');
  if (root === null) throw new RetroPackError(`No "assets" folder in ${folder}. Give the PrinceJS folder you downloaded, or its "assets" folder.`);
  return root;
}

/**
 * Builds the pack from the files under `root/assets` (pure apart from reading
 * them). `read` and `list` are injectable for tests.
 */
export function buildRetroPack(
  root: string,
  options: RetroPackOptions = {},
  read: (path: string) => Buffer = (path) => readFileSync(join(root, path)),
  list: (root: string) => string[] = (dir) => listFolder(dir, 'assets'),
): RetroPack {
  try {
    // The device's importer judges the required files, as before #160.
    const pack = buildPackNode({ list: () => list(root), read }, retroAdventurePackType, { ...options, checkRequired: false });
    return { manifest: pack.manifest as unknown as RetroPack['manifest'], zip: Buffer.from(pack.zip), skipped: pack.skipped };
  } catch (error) {
    if (error instanceof PackBuildError) {
      const message = error.code === 'not_game_files' ? `${error.detail} is missing. This doesn't look like the PrinceJS game files: give the folder that contains "assets".` : error.message;
      throw new RetroPackError(message);
    }
    throw error;
  }
}

/** A plain ZIP: text deflated, media stored (already compressed), no ZIP64, no flags but UTF-8 names. */
export function writeZip(items: readonly { path: string; data: Buffer }[]): Buffer {
  return Buffer.from(writePlainZip(items, nodePackTools.deflateRaw));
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
