/**
 * The precache half of `/sw.js` (#9): what makes the installed web app start
 * and play every game with no connection after its first load.
 *
 * - **Install** fetches every URL of the build's manifest (bypassing the HTTP
 *   cache) into `ludexa-precache-<version>`. Any failure fails the install: the
 *   previous version keeps serving, and the browser tries again on a later
 *   visit. Only a complete cache gets the completion marker.
 * - **Activate** happens only after a complete install, so a version switches
 *   atomically. The previous complete cache is kept, so a page still running the
 *   old version (a game in progress) keeps loading its own chunks; older caches
 *   and incomplete ones are deleted. The new version applies on the next launch.
 * - **Fetch** answers navigations with the cached `index.html` and precached
 *   files from the cache, falling back to the network. Never `/api`, never
 *   another origin, never a non-GET.
 *
 * A worker without a manifest (the dev server) and a worker on the Android
 * app-local origin (the APK serves its bundled files itself, E01.8) cache
 * nothing and intercept nothing: they only carry the Web Push handlers.
 */

/** What the build prepends to `/sw.js` (`build-config/precache.ts`). */
export interface PrecacheManifest {
  readonly version: string;
  readonly urls: readonly string[];
}

/** The Android runtime's app-local host (apps/android `AppOrigin.HOST`). */
export const ANDROID_APP_HOST = 'appassets.androidplatform.net';

export const CACHE_PREFIX = 'ludexa-precache-';
/** Put in a cache only after every URL of its manifest was stored. */
export const COMPLETE_MARKER = '/__ludexa-precache-complete';

/** The messages the page and the worker exchange. */
export const MESSAGE = {
  /** page → worker, with a reply port: the active worker's manifest (or `null`). */
  manifest: 'ludexa:precache-manifest',
  /** page → worker, with a reply port: fetch what is missing again (after an eviction). */
  repair: 'ludexa:precache-repair',
  /** worker → pages: a version finished precaching and is active. */
  ready: 'ludexa:precache-ready',
} as const;

export function cacheNameOf(version: string): string {
  return `${CACHE_PREFIX}${version}`;
}

/** The parts of `CacheStorage` and `Cache` used here (the tests pass fakes). */
export interface CacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
}
export interface CacheStorageLike {
  open(name: string): Promise<CacheLike>;
  has(name: string): Promise<boolean>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
  match(request: string): Promise<Response | undefined>;
}
export type FetchLike = (request: string, init?: RequestInit) => Promise<Response>;

/**
 * Fetches every URL of the manifest that is not cached yet into its version's
 * cache, then marks the cache complete. Throws on the first failed fetch (a
 * non-2xx answer, a redirect, a network error) or a failed write (quota).
 */
export async function precache(caches: CacheStorageLike, manifest: PrecacheManifest, fetcher: FetchLike): Promise<void> {
  const cache = await caches.open(cacheNameOf(manifest.version));
  await Promise.all(
    manifest.urls.map(async (url) => {
      if (await cache.match(url)) return;
      const response = await fetcher(url, { cache: 'reload', credentials: 'same-origin' });
      if (!response.ok || response.redirected) throw new Error(`precache: ${url} answered ${response.status}`);
      await cache.put(url, response);
    }),
  );
  await cache.put(COMPLETE_MARKER, new Response(manifest.version));
}

/**
 * After a version activated: keeps its cache and the newest other complete
 * cache (the version an open page may still be running), deletes the rest.
 * `keys()` lists caches in creation order.
 */
export async function pruneCaches(caches: CacheStorageLike, version: string): Promise<string[]> {
  const current = cacheNameOf(version);
  const others = (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX) && name !== current);
  let keep: string | null = null;
  for (const name of [...others].reverse()) {
    if (await (await caches.open(name)).match(COMPLETE_MARKER)) {
      keep = name;
      break;
    }
  }
  const deleted = others.filter((name) => name !== keep);
  await Promise.all(deleted.map((name) => caches.delete(name)));
  return deleted;
}

/** How the worker answers one request: from a cache, or not at all (the browser's own fetch). */
export type Route = { kind: 'shell' } | { kind: 'asset'; path: string } | { kind: 'pass' };

/** Paths the worker never answers: the API, well-known documents, the worker itself. */
export function isNetworkOnly(path: string): boolean {
  return path === '/api' || path.startsWith('/api/') || path.startsWith('/.well-known/') || path === '/sw.js';
}

export function routeOf(request: { method: string; mode: string; url: string }, origin: string): Route {
  if (request.method !== 'GET') return { kind: 'pass' };
  const url = new URL(request.url);
  if (url.origin !== origin || isNetworkOnly(url.pathname)) return { kind: 'pass' };
  // A game engine's own page (the DOOM player, #170) is a file of the build loaded in a frame:
  // it is answered as that file, never with the app's shell.
  if (request.mode === 'navigate' && !url.pathname.startsWith('/engines/')) return { kind: 'shell' };
  return { kind: 'asset', path: url.pathname };
}

/**
 * The answer for a routed request: the current version's cache first, then any
 * kept version (an old page's chunk), then the network.
 */
export async function respond(route: Exclude<Route, { kind: 'pass' }>, request: Request, caches: CacheStorageLike, version: string, fetcher: (request: Request) => Promise<Response>): Promise<Response> {
  const key = route.kind === 'shell' ? '/index.html' : route.path;
  try {
    const cache = await caches.open(cacheNameOf(version));
    const hit = (await cache.match(key)) ?? (route.kind === 'asset' ? await caches.match(key) : undefined);
    if (hit) return hit;
  } catch {
    // Cache storage unusable (denied, evicted mid-read): the network is the only source left.
  }
  return fetcher(request);
}

/** The worker's global scope, as far as this module uses it. */
export interface PrecacheWorkerScope {
  readonly location: { readonly origin: string; readonly hostname: string };
  readonly caches: CacheStorageLike;
  fetch(request: Request | string, init?: RequestInit): Promise<Response>;
  skipWaiting(): Promise<void>;
  readonly clients: {
    claim(): Promise<void>;
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<ReadonlyArray<{ postMessage(message: unknown): void }>>;
  };
  addEventListener(type: string, listener: (event: never) => void): void;
}

interface ExtendableEvent {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface MessageEvent extends ExtendableEvent {
  readonly data: unknown;
  readonly ports: ReadonlyArray<{ postMessage(message: unknown): void }>;
}

/** True when this worker precaches: it has a manifest and does not run on the Android app-local origin. */
export function precacheEnabled(manifest: PrecacheManifest | undefined, hostname: string): manifest is PrecacheManifest {
  return manifest !== undefined && manifest.urls.length > 0 && hostname !== ANDROID_APP_HOST;
}

/**
 * Wires install, activate, fetch and the page's messages. Without a manifest
 * (or on Android) the worker still takes over at once, as the Web Push worker
 * always did, and handles nothing else.
 */
export function registerPrecacheHandlers(scope: PrecacheWorkerScope, manifest: PrecacheManifest | undefined): void {
  const enabled = precacheEnabled(manifest, scope.location.hostname);
  const fetcher: FetchLike = (url, init) => scope.fetch(url, init);

  scope.addEventListener('install', (event: ExtendableEvent) => {
    event.waitUntil(enabled ? precache(scope.caches, manifest, fetcher).then(() => scope.skipWaiting()) : scope.skipWaiting());
  });

  scope.addEventListener('activate', (event: ExtendableEvent) => {
    event.waitUntil(
      (async () => {
        if (enabled) await pruneCaches(scope.caches, manifest.version);
        await scope.clients.claim();
        if (enabled) {
          for (const client of await scope.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
            client.postMessage({ type: MESSAGE.ready, version: manifest.version });
          }
        }
      })(),
    );
  });

  scope.addEventListener('message', (event: MessageEvent) => {
    const type = (event.data as { type?: unknown } | null)?.type;
    const port = event.ports[0];
    if (type === MESSAGE.manifest) {
      port?.postMessage(enabled ? { version: manifest.version, urls: manifest.urls } : null);
    } else if (type === MESSAGE.repair) {
      if (!enabled) {
        port?.postMessage({ ok: false });
        return;
      }
      event.waitUntil(
        precache(scope.caches, manifest, fetcher).then(
          () => port?.postMessage({ ok: true }),
          () => port?.postMessage({ ok: false }),
        ),
      );
    }
  });

  if (!enabled) return;
  scope.addEventListener('fetch', (event: FetchEvent) => {
    const route = routeOf(event.request, scope.location.origin);
    if (route.kind === 'pass') return;
    event.respondWith(respond(route, event.request, scope.caches, manifest.version, (request) => scope.fetch(request)));
  });
}
