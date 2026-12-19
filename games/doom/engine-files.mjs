// The DOOM engine files the web build ships (#170): Chocolate Doom's WebAssembly port
// (cloudflare/doom-wasm, GPL-2.0), built by engine/build/build.sh, plus Ludexa's player
// page and the engine's settings. They are copied, unhashed, to
// `engines/doom/<version>/`, because the player page loads them by these fixed names.
// Every file is checked against engine/SHA256SUMS, so a changed or missing file fails
// the build instead of shipping.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_VERSION = '65e0d3a-1';
export const ENGINE_DIR = `engines/doom/${ENGINE_VERSION}`;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), 'engine');

/** The files to ship, as { name, bytes }, each checked against SHA256SUMS. */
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
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`engine/SHA256SUMS: bad file name ${name}`);
    const bytes = readFileSync(join(root, name));
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== sha) throw new Error(`engine/${name}: sha256 ${actual} does not match SHA256SUMS`);
    return { name, bytes };
  });
}
