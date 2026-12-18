import { ENABLED_SLICES, ANDROID_IDENTITY_SOURCE } from '@app/shared';
import { requestBack } from '@ludexa/game-sdk';
import { androidIdentity, captureTwaLaunch } from '@marinoscar/platform-web/android-app/headless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';

import { startPrecache } from './pwa/precacheStatus';
import { APP_ROUTES } from './routes';
import { ThemeRoot } from './theme';
// The bundled brand fonts (Bricolage Grotesque, DM Sans): no font comes from the network.
import './theme/fonts';

// The Android companion remembers the installed build from the launch URL before
// anything changes the address (local only; no request). The other slices set
// themselves up inside the account module, which loads only on its own paths.
if (ENABLED_SLICES.includes('android-app')) captureTwaLaunch(undefined, androidIdentity(ANDROID_IDENTITY_SOURCE).storagePrefix);

// The PWA's offline precache (#9): registers /sw.js and reports, once verified,
// that every game plays with no connection. Never in the launch path: nothing waits for it.
startPrecache();

// The system Back bridge (#95): the Android app asks the page first, so a game can close its
// menu or pause instead of leaving. True when something on the page handled it.
(window as Window & { ludexaBack?: () => boolean }).ludexaBack = () => requestBack(window);

const router = createBrowserRouter(APP_ROUTES);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* The Ludexa theme root: the light / dark / system choice (kept on this device), MUI's theme and the baseline. */}
    <ThemeRoot>
      <RouterProvider router={router} />
    </ThemeRoot>
  </StrictMode>,
);
