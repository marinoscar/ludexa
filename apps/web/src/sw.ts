// The app's one service worker, built from this file by `vite.config.ts` into
// /sw.js. It does two jobs:
//
// 1. The PWA's offline precache (#9, `pwa/precacheWorker.ts`): every file of
//    the build, fetched at install into a versioned cache, so the installed web
//    app starts and plays every game with no connection. The build prepends the
//    manifest (`build-config/precache.ts`); without one (the dev server), and on
//    the Android app-local origin, the worker caches and intercepts nothing.
// 2. Web Push (the notifications slice): show the notification the API pushed
//    (ALWAYS: a push that shows nothing makes Chrome print "updated in the
//    background"), hand a click to an open page or open one with the
//    notification's id in `?n=`, and resubscribe when the browser rotates the
//    subscription. It never calls the API (it holds no token).
//
// Import the push handlers from `/service-worker`, never from the `/headless`
// barrel: the barrel pulls React in, which a worker cannot load.
import {
  registerNotificationServiceWorkerHandlers,
  type NotificationsServiceWorkerScope,
} from '@marinoscar/platform-web/notifications/service-worker';

import { registerPrecacheHandlers, type PrecacheManifest, type PrecacheWorkerScope } from './pwa/precacheWorker';

const scope = self as unknown as NotificationsServiceWorkerScope & PrecacheWorkerScope & { __LUDEXA_PRECACHE__?: PrecacheManifest };

// Install (precache, then take over at once: a fixed push handler reaches every
// open tab), activate (prune old caches, claim), fetch and the page's messages.
registerPrecacheHandlers(scope, scope.__LUDEXA_PRECACHE__);

// The favicon doubles as the badge: put PNGs under public/icons for crisper OS toasts.
registerNotificationServiceWorkerHandlers(scope, { icon: '/favicon.svg', badge: '/favicon.svg' });
