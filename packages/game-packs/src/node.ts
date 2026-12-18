/**
 * `@ludexa/game-packs/node` (#160): the builder with Node's SHA-256 and
 * deflate, and a game folder on disk as a source. The CLI and the API use it.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { deflateRawSync } from 'node:zlib';

import { buildPack, type BuiltPack, type PackBuildOptions, type PackSource, type PackTools } from './build.js';
import type { PackType } from './pack-type.js';

export * from './building.js';

export const nodePackTools: PackTools = {
  sha256Hex: (data) => createHash('sha256').update(data).digest('hex'),
  deflateRaw: (data) => deflateRawSync(data),
};

/** Every file under `root/<top>`, as paths relative to `root` with forward slashes, sorted; dot files skipped. */
export function listFolder(root: string, top: string): string[] {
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
  walk(join(root, top));
  return out.sort();
}

/** The folder holding `top` (for example `assets`): the given folder, or its parent when it IS `top`. `null` when neither. */
export function folderRoot(folder: string, top: string): string | null {
  const dir = resolve(folder);
  if (existsSync(join(dir, top)) && statSync(join(dir, top)).isDirectory()) return dir;
  if (basename(dir) === top) return resolve(dir, '..');
  return null;
}

/** A folder on disk as a source: the files under `root/<top>`. */
export function folderSource(root: string, top: string): PackSource {
  return { list: () => listFolder(root, top), read: (path) => readFileSync(join(root, path)) };
}

/** `buildPack` with Node's tools. */
export function buildPackNode(source: PackSource, type: PackType, options: PackBuildOptions = {}): BuiltPack {
  return buildPack(source, type, nodePackTools, options);
}
