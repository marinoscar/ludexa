import { readPrecacheManifest } from '../../build-config/precache';
import { buildServiceWorker } from '../../vite.config';

// The app's one service worker: the PWA's offline precache (#9) and Web Push.
// It is bundled from src/sw.ts into one classic script (no imports: a worker
// cannot load React or share chunks with the app). The production build
// prepends the precache manifest; the bare bundle (the dev server's) has none.
describe('the service worker', () => {
  it('bundles into one self-contained script that precaches, serves offline, shows pushes and handles clicks', async () => {
    const code = await buildServiceWorker();
    for (const event of ['install', 'activate', 'fetch', 'message', 'push', 'notificationclick', 'pushsubscriptionchange']) expect(code).toContain(event);
    expect(code).toContain('ludexa-precache-');
    expect(code).toContain('appassets.androidplatform.net');
    expect(code).not.toMatch(/\bimport\s*[({"']/);
    expect(code).not.toContain('react');
    expect(readPrecacheManifest(code)).toBeNull();
  }, 30_000);
});
