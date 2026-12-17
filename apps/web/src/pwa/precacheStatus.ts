/**
 * The page's half of the PWA's precache (#9): registers `/sw.js` and tells the
 * shell, honestly, whether every file needed to play is cached.
 *
 * "Offline ready" is never assumed from a registration or an `install` event:
 * the page asks the active worker for its manifest and checks, in Cache
 * Storage itself, that every URL is there. It checks again when a worker
 * activates, when the page becomes visible and when the device comes back
 * online. A cache that was evicted is reported at once and refilled when the
 * network allows (the worker's repair); with Cache Storage denied the state is
 * simply `false`. The shell combines it with local storage's health
 * (`services/status.ts`): "Offline ready" needs both.
 *
 * Never on the dev server (its worker caches nothing). On the Android app-local
 * origin no worker is registered for this: the APK serves every file from its
 * own assets (E01.8), so the app is complete offline by construction.
 */
import { createStatusSource, setPrecacheSource, type PrecacheState, type StatusSource } from '../services/status';
import { ANDROID_APP_HOST, cacheNameOf, MESSAGE, type CacheStorageLike, type PrecacheManifest } from './precacheWorker';

/** How long the page waits for the worker to answer a message. */
const ANSWER_TIMEOUT_MS = 5000;
/** How long the page waits for a repair (a full download of what is missing). */
const REPAIR_TIMEOUT_MS = 120_000;

/** True when every URL of the manifest is in its version's cache (never creates a cache). */
export async function verifyPrecache(caches: CacheStorageLike, manifest: PrecacheManifest): Promise<boolean> {
  try {
    const name = cacheNameOf(manifest.version);
    if (manifest.urls.length === 0 || !(await caches.has(name))) return false;
    const cache = await caches.open(name);
    const hits = await Promise.all(manifest.urls.map((url) => cache.match(url)));
    return hits.every((hit) => hit !== undefined && hit.ok);
  } catch {
    // Cache Storage denied or unusable: nothing is known to be cached.
    return false;
  }
}

interface WorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
}

/** Sends a message with a reply port; `undefined` when the worker does not answer in time. */
export function ask<T>(worker: WorkerLike, message: unknown, timeoutMs = ANSWER_TIMEOUT_MS): Promise<T | undefined> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      resolve(undefined);
    }, timeoutMs);
    channel.port1.onmessage = (event: MessageEvent<T>) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data);
    };
    worker.postMessage(message, [channel.port2]);
  });
}

/** What the precache check needs from the browser (the tests pass fakes). */
export interface PrecacheEnvironment {
  readonly serviceWorker: Pick<ServiceWorkerContainer, 'register' | 'getRegistration' | 'addEventListener'>;
  readonly caches: CacheStorageLike;
  isOnline(): boolean;
  onOnline(listener: () => void): void;
  onVisible(listener: () => void): void;
}

/**
 * The precache state as a status source: `false` until the check proves the
 * active worker's cache complete, then `true` until a later check says
 * otherwise. `check()` runs the check now (it also runs on its own triggers).
 */
export function createPrecacheMonitor(env: PrecacheEnvironment): StatusSource<PrecacheState> & { check(): Promise<boolean> } {
  const source = createStatusSource<PrecacheState>(false);
  let running: Promise<boolean> | null = null;
  let again = false;
  let repairing = false;

  const register = () => env.serviceWorker.register('/sw.js').catch(() => undefined);

  async function once(): Promise<boolean> {
    const registration = await env.serviceWorker.getRegistration('/').catch(() => undefined);
    const worker = registration?.active;
    if (!worker) return false;
    const manifest = await ask<PrecacheManifest | null>(worker, { type: MESSAGE.manifest });
    if (!manifest) return false;
    if (await verifyPrecache(env.caches, manifest)) return true;
    // Incomplete while a complete version is active: evicted. Refill it when the network allows.
    if (!repairing && env.isOnline()) {
      repairing = true;
      const repaired = await ask<{ ok: boolean }>(worker, { type: MESSAGE.repair }, REPAIR_TIMEOUT_MS).finally(() => {
        repairing = false;
      });
      if (repaired?.ok) return verifyPrecache(env.caches, manifest);
    }
    return false;
  }

  function check(): Promise<boolean> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let ready = false;
      do {
        again = false;
        ready = await once();
        source.set(ready);
      } while (again);
      running = null;
      return ready;
    })();
    return running;
  }

  env.serviceWorker.addEventListener('controllerchange', () => void check());
  env.serviceWorker.addEventListener('message', (event) => {
    if ((event as MessageEvent<{ type?: unknown }>).data?.type === MESSAGE.ready) void check();
  });
  env.onVisible(() => void check());
  // Back online: a failed install is tried again (register re-runs it), an evicted cache refilled.
  env.onOnline(() => void register().then(() => check()));
  void register().then(() => check());
  return { get: source.get, subscribe: source.subscribe, check };
}

/** Always this value (Android, or a browser that cannot precache). */
function constant(value: PrecacheState): StatusSource<PrecacheState> {
  return { get: () => value, subscribe: () => () => undefined };
}

/**
 * Starts the PWA's precache and plugs its state into the shell's status.
 * Called once by `main.tsx`; production builds only.
 */
export function startPrecache(): void {
  if (import.meta.env.DEV || typeof window === 'undefined') return;
  if (window.location.hostname === ANDROID_APP_HOST) {
    // Every file is in the APK and served from it (apps/android): complete offline by construction.
    setPrecacheSource(constant(true));
    return;
  }
  if (!('serviceWorker' in navigator) || !('caches' in window)) {
    setPrecacheSource(constant(false));
    return;
  }
  setPrecacheSource(
    createPrecacheMonitor({
      serviceWorker: navigator.serviceWorker,
      caches: window.caches as unknown as CacheStorageLike,
      isOnline: () => navigator.onLine,
      onOnline: (listener) => window.addEventListener('online', listener),
      onVisible: (listener) =>
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') listener();
        }),
    }),
  );
}
