import { createPrecacheMonitor, verifyPrecache, type PrecacheEnvironment } from '../../pwa/precacheStatus';
import { cacheNameOf, MESSAGE, precache, type PrecacheManifest } from '../../pwa/precacheWorker';
import { fakeCaches } from './fakeCaches';

const manifest: PrecacheManifest = { version: 'v1', urls: ['/index.html', '/assets/game-a.js'] };
const ok = () => new Response('x');

describe('verifyPrecache', () => {
  it('is true only when every URL is in the version cache', async () => {
    const caches = fakeCaches();
    expect(await verifyPrecache(caches, manifest)).toBe(false);
    expect(await caches.keys()).toEqual([]); // checking never creates the cache
    await precache(caches, manifest, async () => ok());
    expect(await verifyPrecache(caches, manifest)).toBe(true);
    caches.store.get(cacheNameOf('v1'))!.delete('/assets/game-a.js');
    expect(await verifyPrecache(caches, manifest)).toBe(false);
  });

  it('is false for an empty manifest and when Cache Storage is denied', async () => {
    expect(await verifyPrecache(fakeCaches(), { version: 'v1', urls: [] })).toBe(false);
    const denied = { ...fakeCaches(), has: () => Promise.reject(new DOMException('denied', 'SecurityError')) };
    expect(await verifyPrecache(denied, manifest)).toBe(false);
  });
});

/** A browser with a worker that answers the page's messages from `handle`. */
function fakeEnvironment(options: { active: boolean; online?: boolean; handle?: (type: string) => unknown }) {
  const caches = fakeCaches();
  const listeners: Record<string, Array<(event: unknown) => void>> = {};
  let onOnline: () => void = () => undefined;
  const worker = {
    postMessage(message: { type: string }, [port]: MessagePort[]) {
      void Promise.resolve(options.handle?.(message.type)).then((answer) => port!.postMessage(answer));
    },
  };
  const env: PrecacheEnvironment = {
    caches,
    serviceWorker: {
      register: vi.fn(async () => ({}) as ServiceWorkerRegistration),
      getRegistration: vi.fn(async () => (options.active ? ({ active: worker } as unknown as ServiceWorkerRegistration) : undefined)),
      addEventListener: ((type: string, listener: (event: unknown) => void) => (listeners[type] ??= []).push(listener)) as ServiceWorkerContainer['addEventListener'],
    },
    isOnline: () => options.online ?? true,
    onOnline: (listener) => (onOnline = listener),
    onVisible: () => undefined,
  };
  return { env, caches, listeners, online: () => onOnline() };
}

describe('createPrecacheMonitor', () => {
  it('reports false while no worker is active, and registers /sw.js', async () => {
    const { env } = fakeEnvironment({ active: false });
    const monitor = createPrecacheMonitor(env);
    expect(await monitor.check()).toBe(false);
    expect(monitor.get()).toBe(false);
    expect(env.serviceWorker.register).toHaveBeenCalledWith('/sw.js');
  });

  it('reports true once the active worker manifest is verified in the cache', async () => {
    const fake = fakeEnvironment({ active: true, handle: (type) => (type === MESSAGE.manifest ? manifest : undefined) });
    await precache(fake.caches, manifest, async () => ok());
    const monitor = createPrecacheMonitor(fake.env);
    expect(await monitor.check()).toBe(true);
    expect(monitor.get()).toBe(true);
  });

  it('after an eviction offline reports false, and repairs once back online', async () => {
    let online = false;
    const fake = fakeEnvironment({
      active: true,
      get online() {
        return online;
      },
      handle: async (type) => {
        if (type === MESSAGE.manifest) return manifest;
        await precache(fake.caches, manifest, async () => ok());
        return { ok: true };
      },
    });
    await precache(fake.caches, manifest, async () => ok());
    const monitor = createPrecacheMonitor(fake.env);
    expect(await monitor.check()).toBe(true);
    await fake.caches.delete(cacheNameOf('v1'));
    expect(await monitor.check()).toBe(false);
    online = true;
    expect(await monitor.check()).toBe(true);
  });

  it('stays false when the worker does not report its manifest (no precache in this build)', async () => {
    const { env } = fakeEnvironment({ active: true, handle: () => null });
    expect(await createPrecacheMonitor(env).check()).toBe(false);
  });

  it('checks again when a worker announces a finished precache', async () => {
    const fake = fakeEnvironment({ active: true, handle: (type) => (type === MESSAGE.manifest ? manifest : undefined) });
    const monitor = createPrecacheMonitor(fake.env);
    expect(await monitor.check()).toBe(false);
    await precache(fake.caches, manifest, async () => ok());
    for (const listener of fake.listeners.message ?? []) listener({ data: { type: MESSAGE.ready } });
    await vi.waitFor(() => expect(monitor.get()).toBe(true));
  });
});
