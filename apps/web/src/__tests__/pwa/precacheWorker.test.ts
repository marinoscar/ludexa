import {
  cacheNameOf,
  COMPLETE_MARKER,
  MESSAGE,
  precache,
  precacheEnabled,
  pruneCaches,
  registerPrecacheHandlers,
  respond,
  routeOf,
  type PrecacheWorkerScope,
} from '../../pwa/precacheWorker';
import { fakeCaches } from './fakeCaches';

const manifest = { version: 'v1', urls: ['/index.html', '/assets/game-a.js', '/assets/font.woff2'] };
const ok = (body = 'x') => new Response(body, { status: 200 });

describe('precache', () => {
  it('stores every URL with the HTTP cache bypassed, then marks the cache complete', async () => {
    const caches = fakeCaches();
    const fetcher = vi.fn(async (url: string) => ok(url));
    await precache(caches, manifest, fetcher);
    const entries = caches.store.get(cacheNameOf('v1'))!;
    expect([...entries.keys()].sort()).toEqual([...manifest.urls, COMPLETE_MARKER].sort());
    expect(fetcher).toHaveBeenCalledWith('/assets/game-a.js', expect.objectContaining({ cache: 'reload' }));
  });

  it('fails on one missing file and leaves the cache unmarked (never reported complete)', async () => {
    const caches = fakeCaches();
    const fetcher = async (url: string) => (url === '/assets/game-a.js' ? new Response('', { status: 404 }) : ok());
    await expect(precache(caches, manifest, fetcher)).rejects.toThrow('/assets/game-a.js');
    expect(caches.store.get(cacheNameOf('v1'))!.has(COMPLETE_MARKER)).toBe(false);
  });

  it('fails on a network error, and a retry fetches only what is missing', async () => {
    const caches = fakeCaches();
    await expect(precache(caches, manifest, async (url) => (url === '/assets/font.woff2' ? Promise.reject(new TypeError('offline')) : ok()))).rejects.toThrow();
    const retry = vi.fn(async () => ok());
    await precache(caches, manifest, retry);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(caches.store.get(cacheNameOf('v1'))!.has(COMPLETE_MARKER)).toBe(true);
  });
});

describe('pruneCaches', () => {
  it('keeps the active version and the newest previous complete one, deletes older and incomplete ones', async () => {
    const caches = fakeCaches();
    await precache(caches, { version: 'old', urls: ['/index.html'] }, async () => ok());
    await precache(caches, { version: 'prev', urls: ['/index.html'] }, async () => ok());
    await caches.open(cacheNameOf('partial'));
    await precache(caches, { version: 'new', urls: ['/index.html'] }, async () => ok());
    await caches.open('someone-else');
    const deleted = await pruneCaches(caches, 'new');
    expect(deleted.sort()).toEqual([cacheNameOf('old'), cacheNameOf('partial')].sort());
    expect(await caches.keys()).toEqual([cacheNameOf('prev'), cacheNameOf('new'), 'someone-else']);
  });
});

describe('routeOf', () => {
  const origin = 'https://ludexa.example.test';
  it('answers navigations with the shell and same-origin GETs from the cache', () => {
    expect(routeOf({ method: 'GET', mode: 'navigate', url: `${origin}/games/tally?x=1` }, origin)).toEqual({ kind: 'shell' });
    expect(routeOf({ method: 'GET', mode: 'cors', url: `${origin}/assets/a.js` }, origin)).toEqual({ kind: 'asset', path: '/assets/a.js' });
  });

  it('answers a game engine’s page in a frame as its own file, not the shell (#170)', () => {
    expect(routeOf({ method: 'GET', mode: 'navigate', url: `${origin}/engines/doom/65e0d3a-1/player.html` }, origin)).toEqual({ kind: 'asset', path: '/engines/doom/65e0d3a-1/player.html' });
  });
  it('never touches the API, well-known documents, the worker, other origins or non-GETs', () => {
    for (const url of [`${origin}/api/auth/me`, `${origin}/api`, `${origin}/.well-known/assetlinks.json`, `${origin}/sw.js`, 'https://other.example.test/a.js']) {
      expect(routeOf({ method: 'GET', mode: 'navigate', url }, origin)).toEqual({ kind: 'pass' });
    }
    expect(routeOf({ method: 'POST', mode: 'cors', url: `${origin}/assets/a.js` }, origin)).toEqual({ kind: 'pass' });
  });
});

describe('respond', () => {
  it('serves the current version, then a kept version (an old page), then the network', async () => {
    const caches = fakeCaches();
    await precache(caches, { version: 'prev', urls: ['/assets/old.js'] }, async () => ok('old'));
    await precache(caches, { version: 'new', urls: ['/index.html', '/assets/new.js'] }, async (url) => ok(url));
    const network = vi.fn(async () => ok('network'));
    const request = new Request('https://ludexa.example.test/x');
    expect(await (await respond({ kind: 'shell' }, request, caches, 'new', network)).text()).toBe('/index.html');
    expect(await (await respond({ kind: 'asset', path: '/assets/new.js' }, request, caches, 'new', network)).text()).toBe('/assets/new.js');
    expect(await (await respond({ kind: 'asset', path: '/assets/old.js' }, request, caches, 'new', network)).text()).toBe('old');
    expect(await (await respond({ kind: 'asset', path: '/assets/unknown.js' }, request, caches, 'new', network)).text()).toBe('network');
  });

  it('falls back to the network when Cache Storage throws', async () => {
    const caches = { ...fakeCaches(), open: () => Promise.reject(new DOMException('denied', 'SecurityError')) };
    const network = vi.fn(async () => ok('network'));
    expect(await (await respond({ kind: 'shell' }, new Request('https://ludexa.example.test/'), caches, 'v1', network)).text()).toBe('network');
  });
});

describe('registerPrecacheHandlers', () => {
  function fakeScope(hostname: string) {
    const listeners = new Map<string, (event: never) => void>();
    const scope: PrecacheWorkerScope = {
      location: { origin: `https://${hostname}`, hostname },
      caches: fakeCaches(),
      fetch: vi.fn(async () => ok()),
      skipWaiting: vi.fn(async () => undefined),
      clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []) },
      addEventListener: (type, listener) => listeners.set(type, listener),
    };
    return { scope, listeners };
  }

  it('precaches before it takes over, and answers the manifest message', async () => {
    const { scope, listeners } = fakeScope('ludexa.example.test');
    registerPrecacheHandlers(scope, manifest);
    let installed: Promise<unknown> = Promise.resolve();
    listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => (installed = p) } as never);
    await installed;
    expect(scope.skipWaiting).toHaveBeenCalled();
    expect(await scope.caches.has(cacheNameOf('v1'))).toBe(true);
    const reply = vi.fn();
    listeners.get('message')!({ data: { type: MESSAGE.manifest }, ports: [{ postMessage: reply }], waitUntil: () => undefined } as never);
    expect(reply).toHaveBeenCalledWith({ version: 'v1', urls: manifest.urls });
    expect(listeners.has('fetch')).toBe(true);
  });

  it('caches and intercepts nothing on the Android app-local origin or without a manifest', async () => {
    expect(precacheEnabled(manifest, 'appassets.androidplatform.net')).toBe(false);
    expect(precacheEnabled(undefined, 'localhost')).toBe(false);
    const { scope, listeners } = fakeScope('appassets.androidplatform.net');
    registerPrecacheHandlers(scope, manifest);
    let installed: Promise<unknown> = Promise.resolve();
    listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => (installed = p) } as never);
    await installed;
    expect(scope.fetch).not.toHaveBeenCalled();
    expect(await scope.caches.keys()).toEqual([]);
    expect(listeners.has('fetch')).toBe(false);
    const reply = vi.fn();
    listeners.get('message')!({ data: { type: MESSAGE.manifest }, ports: [{ postMessage: reply }], waitUntil: () => undefined } as never);
    expect(reply).toHaveBeenCalledWith(null);
  });
});
