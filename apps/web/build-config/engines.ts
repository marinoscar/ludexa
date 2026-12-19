/**
 * The games' engine files: js-dos's DOSBox files (#172) and the DOOM engine with its
 * player page (#170) and ScummVM with its player page (#171), served by the dev server and emitted by the build at fixed,
 * unhashed paths under `engines/<engine>/<version>/` (the engines load them by name).
 * Being files of the build, they are in the precache like every other file, so an
 * engine is on the device before a game is opened, and the APK carries them. Nothing
 * is fetched from another host. Each game checks its files against its own
 * SHA256SUMS, so a changed or missing file fails the build.
 */
import type { Plugin } from 'vite';
import { ENGINE_DIR as DOOM_DIR, engineFiles as doomFiles } from '@ludexa/game-doom/engine-files';
import { ENGINE_DIR as SCUMMVM_DIR, engineFiles as scummvmFiles } from '@ludexa/game-scummvm/engine-files';
import { ENGINE_DIR as DOS_DIR, engineFiles as dosFiles } from '@ludexa/game-dos-games/engine-files';

const ENGINES: readonly { readonly dir: string; readonly files: () => readonly { name: string; bytes: Uint8Array }[] }[] = [
  { dir: DOS_DIR, files: dosFiles },
  { dir: DOOM_DIR, files: doomFiles },
  { dir: SCUMMVM_DIR, files: scummvmFiles },
];

const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.cfg': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ini': 'text/plain; charset=utf-8',
  '.json': 'application/json',
};
const typeOf = (name: string) => TYPES[name.slice(name.lastIndexOf('.'))] ?? 'application/octet-stream';

const allFiles = () => ENGINES.flatMap((e) => e.files().map((f) => ({ path: `${e.dir}/${f.name}`, bytes: f.bytes })));

export function enginesPlugin(): Plugin {
  return {
    name: 'ludexa-engines',
    configureServer(server) {
      const files = new Map(allFiles().map((f) => [`/${f.path}`, f.bytes]));
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        const bytes = files.get(path);
        if (!bytes) return next();
        res.setHeader('Content-Type', typeOf(path));
        res.end(bytes);
      });
    },
    generateBundle() {
      for (const file of allFiles()) this.emitFile({ type: 'asset', fileName: file.path, source: file.bytes });
    },
  };
}
