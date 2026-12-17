/**
 * The PWA's precache manifest (#9): every file of the production build the
 * installed web app needs to start and play with no connection.
 *
 * It is computed from `dist/` after Vite wrote it, so it holds exactly what was
 * built: the shell, every lazy chunk of every registered game, every font
 * subset, image, icon and the web app manifest. No game needs a first visit to
 * be cached. The version is a hash of every file's path and contents, so any
 * change to any file is a new version (a new cache, a new `/sw.js`).
 *
 * The manifest is prepended to `/sw.js` as one assignment
 * (`self.__LUDEXA_PRECACHE__ = {...}`); the worker (`src/pwa/precacheWorker.ts`)
 * reads it. A worker without it (the dev server) caches nothing.
 *
 * Config-side code, like `build-info.ts`: the React tree never imports it.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** The global the worker reads the manifest from. */
export const PRECACHE_GLOBAL = '__LUDEXA_PRECACHE__';

/** What the worker precaches: root-relative URLs and the version they belong to. */
export interface PrecacheManifest {
  /** A content hash of every precached file: the cache's name is `ludexa-precache-<version>`. */
  version: string;
  /** Root-relative URLs (`/index.html`, `/assets/…`), sorted. */
  urls: string[];
}

/**
 * Files of the build that are never precached: the worker itself (the browser
 * fetches it), the Android build stamp (`build-info.json`, read by Gradle, not
 * by the app) and source maps.
 */
export function isPrecached(path: string): boolean {
  return path !== 'sw.js' && path !== 'build-info.json' && !path.endsWith('.map');
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

/** The precache manifest of a build directory (`apps/web/dist`). */
export function createPrecacheManifest(dir: string): PrecacheManifest {
  const files = [...walk(dir)].map((path) => ({ path, rel: relative(dir, path).split(sep).join('/') })).filter(({ rel }) => isPrecached(rel));
  const version = createHash('sha256');
  const urls: string[] = [];
  for (const { path, rel } of files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    urls.push(`/${rel}`);
    version.update(`${rel}\0${createHash('sha256').update(readFileSync(path)).digest('hex')}\n`);
  }
  if (!urls.includes('/index.html')) throw new Error(`${dir} has no index.html: the precache would have no offline shell`);
  return { version: version.digest('hex').slice(0, 16), urls };
}

/** `/sw.js`: the manifest assignment followed by the worker's bundled code. */
export function withPrecacheManifest(workerCode: string, manifest: PrecacheManifest): string {
  return `self.${PRECACHE_GLOBAL}=${JSON.stringify(manifest)};\n${workerCode}`;
}

/** The manifest back out of a built `/sw.js` (tests and the e2e); `null` when it has none. */
export function readPrecacheManifest(swCode: string): PrecacheManifest | null {
  const prefix = `self.${PRECACHE_GLOBAL}=`;
  if (!swCode.startsWith(prefix)) return null;
  const line = swCode.slice(prefix.length, swCode.indexOf('\n'));
  return JSON.parse(line.replace(/;$/, '')) as PrecacheManifest;
}
