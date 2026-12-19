// The ScummVM engine files the web build ships (#171): ScummVM 2026.4.0 compiled to
// WebAssembly (GPL-3.0-or-later), built by engine/build/build.sh, its data for the four
// adventures it plays, plus Ludexa's player page. They are copied, unhashed, to
// `engines/scummvm/<version>/`, because the player page and the engine load them by these
// fixed names (the engine reads `data/` by that path: build.sh sets it). Every file is
// checked against engine/SHA256SUMS, so a changed or missing file fails the build.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_VERSION = '2026.4.0-1';
export const ENGINE_DIR = `engines/scummvm/${ENGINE_VERSION}`;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), 'engine');
const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*){0,2}$/;

/** The files to ship, as { name, bytes } (a name may be under `data/`), each checked against SHA256SUMS. */
export function engineFiles(root = ROOT) {
  const sums = readFileSync(join(root, 'SHA256SUMS'), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [sha, name] = line.split(/\s+\*?/);
      return { sha, name };
    });
  if (sums.length === 0) throw new Error('engine/SHA256SUMS lists no files');
  return sums.map(({ sha, name }) => {
    if (!NAME.test(name) || name.includes('..')) throw new Error(`engine/SHA256SUMS: bad file name ${name}`);
    const bytes = readFileSync(join(root, name));
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== sha) throw new Error(`engine/${name}: sha256 ${actual} does not match SHA256SUMS`);
    return { name, bytes };
  });
}
