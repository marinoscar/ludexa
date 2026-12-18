import { Box, CircularProgress } from '@mui/material';
import type { ReactElement } from 'react';
import { Outlet, type RouteObject } from 'react-router-dom';

import { AccountGate } from './account/AccountGate';
import { PlayerGate } from './account/PlayerGate';
import { AchievementsPage } from './pages/consumer/AchievementsPage';
import { GameDetailsPage } from './pages/consumer/GameDetailsPage';
import { GameStatsPage } from './pages/consumer/GameStatsPage';
import { LibraryPage } from './pages/consumer/LibraryPage';
import { PlayPage } from './pages/consumer/PlayPage';
import { ProfilesPage } from './pages/consumer/ProfilesPage';
import { SettingsPage } from './pages/consumer/SettingsPage';
import { StatsPage } from './pages/consumer/StatsPage';
import { ProfilesProvider } from './services/profiles';
import { ConsumerShell } from './shell/ConsumerShell';
import { SyncBoot } from './sync/SyncBoot';

const opening = (
  <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100dvh' }}>
    <CircularProgress aria-label="Opening Ludexa" />
  </Box>
);

/**
 * The local store and the active profile around every consumer page, backup
 * sync in the background, and the sign-in gate (#137): a device that has not
 * signed in sees only the sign-in screen. The account pages (`AccountGate`) sit
 * outside it, so signing in is always reachable.
 */
function ConsumerRoot(): ReactElement {
  return (
    <ProfilesProvider fallback={opening}>
      <SyncBoot />
      <PlayerGate>
        <Outlet />
      </PlayerGate>
    </ProfilesProvider>
  );
}

/**
 * The app's routes, path-based (the web server and the APK's local server both
 * answer any extensionless path with index.html). The consumer shell is the
 * entry; the account module (sign-in, administration) is the lazy catch-all.
 */
export const APP_ROUTES: RouteObject[] = [
  {
    element: <ConsumerRoot />,
    children: [
      {
        element: <ConsumerShell />,
        children: [
          { index: true, element: <LibraryPage /> },
          { path: 'games/:gameId', element: <GameDetailsPage /> },
          { path: 'stats', element: <StatsPage /> },
          { path: 'stats/:gameId', element: <GameStatsPage /> },
          { path: 'achievements', element: <AchievementsPage /> },
          { path: 'profiles', element: <ProfilesPage /> },
          { path: 'settings', element: <SettingsPage /> },
        ],
      },
      { path: 'play/:gameId', element: <PlayPage /> },
    ],
  },
  { path: '*', element: <AccountGate /> },
];
