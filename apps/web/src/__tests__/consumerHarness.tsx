// Renders the consumer app (the real routes, theme and services) at a path, over
// a fresh fake-indexeddb database per test.
import 'fake-indexeddb/auto';

import { render, type RenderResult } from '@testing-library/react';
import { createDexieStore, type DexieLocalStore } from '@ludexa/local-storage';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';

import { APP_ROUTES } from '../routes';
import { setLocalStoreFactory } from '../services/appStore';
import { ThemeRoot } from '../theme';

let n = 0;

/** A new empty database, made the app's store. */
export async function freshStore(): Promise<DexieLocalStore> {
  const store = createDexieStore({ name: `ludexa-consumer-${Date.now()}-${(n += 1)}` });
  setLocalStoreFactory(() => store);
  return store;
}

/** jsdom has no matchMedia; the theme root asks for `prefers-color-scheme`. */
export function installMatchMedia(): void {
  if (typeof window.matchMedia === 'function') return;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

export function renderConsumer(path: string): RenderResult & { router: ReturnType<typeof createMemoryRouter> } {
  installMatchMedia();
  const router = createMemoryRouter(APP_ROUTES, { initialEntries: [path] });
  const result = render(
    <ThemeRoot>
      <RouterProvider router={router} />
    </ThemeRoot>,
  );
  return { ...result, router };
}

/** A session of Tally, as the play page would have saved it. */
export async function seedTallySession(store: DexieLocalStore, profileId: string): Promise<string> {
  const session = await store.createSession({
    profileId,
    gameId: 'test-game',
    saveSchemaVersion: 2,
    mode: 'classic',
    seed: 1,
    state: {
      envelope: 1,
      game: { target: 15, deck: [3, 4, 5, 6, 7, 8, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2], total: 0, taken: [], skipsLeft: 3, moves: 0, status: 'playing' },
      meta: { gameVersion: '0.1.0', activeMs: 0, startedAt: 0 },
    },
  });
  return session.id;
}
