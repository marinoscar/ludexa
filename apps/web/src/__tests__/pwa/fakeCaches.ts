import type { CacheLike, CacheStorageLike } from '../../pwa/precacheWorker';

/** An in-memory Cache Storage: caches in creation order, entries by URL. */
export function fakeCaches(): CacheStorageLike & { store: Map<string, Map<string, Response>> } {
  const store = new Map<string, Map<string, Response>>();
  const cacheOf = (entries: Map<string, Response>): CacheLike => ({
    match: async (url) => entries.get(url)?.clone(),
    put: async (url, response) => {
      entries.set(url, response);
    },
  });
  return {
    store,
    async open(name) {
      if (!store.has(name)) store.set(name, new Map());
      return cacheOf(store.get(name)!);
    },
    has: async (name) => store.has(name),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    async match(url) {
      for (const entries of store.values()) {
        const hit = entries.get(url);
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
}
