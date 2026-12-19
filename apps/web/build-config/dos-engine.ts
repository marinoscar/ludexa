/**
 * The DOS Games engine (#172): js-dos's DOSBox files, served by the dev server and
 * emitted by the build at fixed, unhashed paths under `engines/js-dos/<version>/`
 * (the engine loads them by name). Being files of the build, they are in the
 * precache like every other file, so the engine is on the device before a game is
 * opened, and the APK carries them. Nothing is fetched from another host.
 */
import type { Plugin } from 'vite';
import { ENGINE_DIR, engineFiles } from '@ludexa/game-dos-games/engine-files';

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };
const typeOf = (name: string) => TYPES[name.slice(name.lastIndexOf('.'))] ?? 'application/octet-stream';

export function dosEnginePlugin(): Plugin {
  return {
    name: 'ludexa-dos-engine',
    configureServer(server) {
      const files = new Map(engineFiles().map((f) => [`/${ENGINE_DIR}/${f.name}`, f.bytes]));
      server.middlewares.use((req, res, next) => {
        const bytes = files.get((req.url ?? '').split('?')[0] ?? '');
        if (!bytes) return next();
        res.setHeader('Content-Type', typeOf(req.url ?? ''));
        res.end(bytes);
      });
    },
    generateBundle() {
      for (const file of engineFiles()) this.emitFile({ type: 'asset', fileName: `${ENGINE_DIR}/${file.name}`, source: file.bytes });
    },
  };
}
