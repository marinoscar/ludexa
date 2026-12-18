/**
 * Shared by the Retro Adventure e2e checks: bundles a page harness with esbuild
 * and serves it, Phaser, the legacy runtime and (optionally) a pack directory
 * from one origin under the Android app's Content-Security-Policy.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const GAME = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const ANDROID_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

export function loadChromium() {
  try {
    return require('playwright').chromium;
  } catch {
    console.error('Playwright is not on the require path. Set NODE_PATH to the node_modules that holds it.');
    process.exit(2);
  }
}

const TYPES = { '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.wav': 'audio/wav', '.fnt': 'application/xml', '.html': 'text/html' };

/** Starts the server; `packDir` is served under /pack/. */
export async function serveHarness(entry, { packDir } = {}) {
  const esbuild = require('esbuild');
  const bundle = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    jsx: 'automatic',
    plugins: [
      {
        name: 'url-imports',
        setup(build) {
          build.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'url' }));
          build.onLoad({ filter: /.*/, namespace: 'url' }, (args) => ({
            contents: `export default ${JSON.stringify(args.path.includes('phaser') ? '/phaser.min.js' : '/retro-legacy-princejs.js')};`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  const fixed = {
    '/': ['text/html', '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>retro harness</title><style>body{margin:0;background:#000}</style><div id="game"></div><script type="module" src="/harness.js"></script>'],
    '/harness.js': ['text/javascript', bundle.outputFiles[0].text],
    '/phaser.min.js': ['text/javascript', readFileSync(require.resolve(process.env.PHASER_UNMINIFIED ? 'phaser/build/phaser.js' : 'phaser/build/phaser.min.js'))],
    '/retro-legacy-princejs.js': ['text/javascript', readFileSync(join(GAME, 'vendor/princejs/generated/retro-legacy-princejs.js'))],
  };
  const server = createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    let file = fixed[url];
    if (!file && packDir && url.startsWith('/pack/')) {
      const path = normalize(join(packDir, decodeURIComponent(url.slice('/pack/'.length))));
      if (path.startsWith(packDir) && existsSync(path) && statSync(path).isFile()) {
        file = [TYPES[path.slice(path.lastIndexOf('.'))] ?? 'application/octet-stream', readFileSync(path)];
      }
    }
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': file[0], 'content-security-policy': ANDROID_CSP, 'cache-control': 'no-store' });
    res.end(file[1]);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
