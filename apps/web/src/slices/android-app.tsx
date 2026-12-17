// The Android companion slice, on the web: the admin page (trusted apps, hosted
// APK releases, a test push), the "update available" banner shown ONLY inside the
// Android app's Trusted Web Activity, and the launch capture that remembers the
// installed build before the router drops the `?source=twa&appVersion=...`
// parameters. The Kotlin shell is built by the CLI's `android` command.
import { ANDROID_IDENTITY_SOURCE } from '@app/shared';
import { androidIdentity, captureTwaLaunch } from '@marinoscar/platform-web/android-app/headless';
import { AndroidUpdateBanner, androidAppSettingsPage } from '@marinoscar/platform-web/android-app/ui';
import PhoneAndroidOutlinedIcon from '@mui/icons-material/PhoneAndroidOutlined';
import { lazy } from 'react';

import type { WebSlice } from './slice';

const AndroidDownloadPage = lazy(() => import('./AndroidDownloadPage').then((m) => ({ default: m.AndroidDownloadPage })));
const AndroidAppPage = lazy(() => import('@marinoscar/platform-web/android-app/ui').then((m) => ({ default: m.AndroidAppPage })));

/** The Android identity every surface shares (derived from identity.json like the Gradle build derives it). */
export const ANDROID_IDENTITY = androidIdentity(ANDROID_IDENTITY_SOURCE);

function UpdateBanner() {
  return <AndroidUpdateBanner keyPrefix={ANDROID_IDENTITY.storagePrefix} />;
}

export const androidAppWebSlice: WebSlice = {
  id: 'android-app',
  setup: () => captureTwaLaunch(undefined, ANDROID_IDENTITY.storagePrefix),
  banners: [UpdateBanner],
  // `system_settings:read` is the exact string `GET /api/admin/android-app` enforces; writes are gated inside the page.
  // The self-hosted download page (#12): any signed-in user (`GET /api/android-app/releases/latest`
  // is @Auth() with no permission). `settings/android-app` is the address `ludexa android publish` prints.
  routes: [
    { path: 'admin/settings/android', permission: 'system_settings:read', element: <AndroidAppPage /> },
    { path: 'account/settings/android-app', element: <AndroidDownloadPage /> },
    { path: 'settings/android-app', element: <AndroidDownloadPage /> },
  ],
  adminCards: [{ group: 'General', cards: [{ ...androidAppSettingsPage.card, Icon: androidAppSettingsPage.Icon }] }],
  userCards: [
    {
      group: 'Account',
      cards: [
        {
          title: 'Android app',
          description: 'Download the Android app this server hosts. Every game plays offline once it is installed.',
          Icon: PhoneAndroidOutlinedIcon,
          path: '/account/settings/android-app',
        },
      ],
    },
  ],
};
