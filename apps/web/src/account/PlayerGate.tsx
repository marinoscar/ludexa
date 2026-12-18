import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { useEffect, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { BrandLogo } from '../brand/BrandLogo';
import { getNativeBridge } from '../native/bridge';
import { nativeSessionState } from '../native/session';
import { useBackupView } from '../services/backup';
import { useProfiles } from '../services/profiles';

/** Where the sign-in screen sends the player: Settings → Account, which returns to `next` once signed in. */
export const SIGN_IN_PATH = '/account?next=%2F';

/** A play route: a lock found during play waits for the next library visit (AGENTS.md, "No interruption of play"). */
export function isPlayPath(pathname: string): boolean {
  return pathname === '/play' || pathname.startsWith('/play/');
}

const subscribeOnline = (notify: () => void): (() => void) => {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
};
const isOnline = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

/**
 * In the Android app, the server it signs in to (built into the APK, #140), as
 * a host name; `null` on the web (the page's own server) or when unknown. Asks
 * the native side, which answers from the device: no network.
 */
function useNativeServer(): string | null {
  const [server, setServer] = useState<string | null>(null);
  useEffect(() => {
    const bridge = getNativeBridge();
    if (!bridge) return;
    let live = true;
    void nativeSessionState(bridge)
      .then((state) => {
        if (!live || state.state !== 'signed-out' || !state.server) return;
        try {
          setServer(new URL(state.server).host);
        } catch {
          // not a URL: say nothing
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return server;
}

/** The full-screen sign-in request: the only screen a device without a sign-in sees. */
export function SignInRequired({ again }: { again: boolean }): ReactElement {
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  const server = useNativeServer();
  return (
    <Box component="main" sx={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', p: 3 }}>
      <Stack spacing={2.5} sx={{ maxWidth: 440, alignItems: 'flex-start' }} data-sign-in-required={again ? 'again' : 'first'}>
        <BrandLogo />
        <Typography variant="h5" component="h1">
          {again ? 'Sign in again to keep playing' : 'Sign in to play'}
        </Typography>
        <Typography>
          {again
            ? 'Your sign-in on this device ended. Your games, saves and progress here are kept: sign in with the same account to pick up where you left off.'
            : 'Ludexa is for invited players. Sign in with the account you were invited with.'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          This device needs the internet once, to sign in. After that, games play offline, and you stay signed in for a year after you last open Ludexa online.
        </Typography>
        {server && (
          <Typography variant="body2" color="text.secondary" data-server>
            Signs in to {server}.
          </Typography>
        )}
        {!online && (
          <Typography variant="body2" role="status">
            You&apos;re offline. Connect to the internet to sign in.
          </Typography>
        )}
        <Button component={RouterLink} to={SIGN_IN_PATH} variant="contained" disableElevation sx={{ minHeight: 48 }}>
          {again ? 'Sign in again' : 'Sign in'}
        </Button>
        {again && (
          <Typography variant="body2" color="text.secondary">
            If you can&apos;t sign in any more, ask the person who invited you.
          </Typography>
        )}
      </Stack>
    </Box>
  );
}

/**
 * This browser keeps nothing (IndexedDB refused: a locked-down or private
 * window). A sign-in could not be remembered, so the device cannot play; the
 * screen says how to fix it instead of offering a sign-in that would be lost.
 */
export function StorageUnavailable(): ReactElement {
  return (
    <Box component="main" sx={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', p: 3 }}>
      <Stack spacing={2.5} sx={{ maxWidth: 440, alignItems: 'flex-start' }} data-sign-in-required="no-storage">
        <BrandLogo />
        <Typography variant="h5" component="h1">
          Ludexa can&apos;t store anything in this browser
        </Typography>
        <Typography>
          Playing needs a sign-in that this device remembers, and this browser isn&apos;t letting Ludexa keep data. Leave private browsing or allow site
          data for this site, then open Ludexa again.
        </Typography>
      </Stack>
    </Box>
  );
}

const opening = (
  <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100dvh' }}>
    <CircularProgress aria-label="Opening Ludexa" />
  </Box>
);

/**
 * Sign-in required to play (#137, docs/decisions/sign-in-required.md).
 *
 * The decision is local: the device's account (`device.account`, written at
 * sign-in by Settings → Account, read by `SyncBoot`) and the backup status.
 * Nothing here sends a request, so a signed-in device opens the library
 * offline. With no account, every consumer page is the sign-in screen. When
 * the server refused the session (`paused-unauthorized`: expired, signed out
 * everywhere, or the player deactivated), the screen asks to sign in again, but
 * never in front of a running game: a play route keeps playing, and the lock
 * applies at the next library visit. Local data is never touched. The same
 * gate runs in the Android app (#140), where the sign-in is the native one.
 */
export function PlayerGate({ children }: { children: ReactNode }): ReactElement {
  const { account, status } = useBackupView();
  const { health } = useProfiles();
  const { pathname } = useLocation();
  if (health === 'unavailable') return <StorageUnavailable />;
  if (account === undefined) return opening;
  if (account === null) return <SignInRequired again={false} />;
  if (status?.state === 'paused-unauthorized' && !isPlayPath(pathname)) return <SignInRequired again />;
  return <>{children}</>;
}
