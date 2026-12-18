import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import { BrandLogo } from '../brand/BrandLogo';
import type { NativeBridge } from '../native/bridge';
import {
  nativeCancelSignIn,
  nativeSessionState,
  nativeSignIn,
  nativeSignOut,
  type NativeAccount,
  type NativeSessionState,
} from '../native/session';
import { readDeviceAccount, useBackupView, writeDeviceAccount, type DeviceAccount } from '../services/backup';
import { bindPlayer } from '../services/players';
import { useProfiles } from '../services/profiles';
import { endDeviceBackup, startSyncRuntime } from '../sync/runtime';
import { safeNext } from './AccountPage';
import { BackupStatus, Card, PlayerProfiles, Restoring } from './BackupCards';
import { needsRestore, restorePlayer } from './restore';

/** How often the page asks the native side whether the browser approval arrived (no network: the native side polls the API). */
export const PENDING_POLL_MS = 2000;

const deviceAccountOf = (account: NativeAccount): DeviceAccount => ({ accountId: account.accountId, displayName: account.displayName });

/** The host a player recognises, from the server's origin (`https://ludexa.example.test` → `ludexa.example.test`). */
export function serverName(server: string | undefined): string | null {
  if (!server) return null;
  try {
    return new URL(server).host;
  } catch {
    return null;
  }
}

function Unavailable(): ReactElement {
  return (
    <Card id="account-sign-in" title="This app can't sign in">
      <Typography>This copy of Ludexa was built without a server to sign in to, so nobody can sign in with it.</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        Install the app from your Ludexa server instead. Everything already on this phone is kept.
      </Typography>
    </Card>
  );
}

function SignInOffer({ again, account, server, busy, failed, onSignIn, onStop }: {
  again: boolean;
  account: DeviceAccount | null;
  server?: string | null;
  busy: boolean;
  failed: boolean;
  onSignIn(): void;
  onStop(): void;
}): ReactElement {
  return (
    <Card id="account-sign-in" title={again ? 'Sign in again to keep playing' : 'Sign in to play'}>
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        {again ? (
          <Typography>Sign in again{account?.displayName ? ` as ${account.displayName}` : ''} to keep playing and backing up.</Typography>
        ) : (
          <Typography>Ludexa is for invited players. Sign in with the account you were invited with.</Typography>
        )}
        <Typography variant="body2" color="text.secondary">
          {again
            ? 'Your games, saves and progress on this device are kept. Changes wait on this device and are backed up after you sign in.'
            : 'This phone needs the internet once, to sign in. Signing in opens your browser; after that, games play offline. You stay signed in on this phone as long as you open Ludexa online at least once a year.'}
        </Typography>
        {server && (
          <Typography variant="body2" color="text.secondary" data-server>
            Signs in to {server}.
          </Typography>
        )}
        {failed && (
          <Alert severity="info" sx={{ width: '100%' }}>
            The server could not be reached. Try again when you are online.
          </Alert>
        )}
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="contained" disableElevation disabled={busy} sx={{ minHeight: 48 }} onClick={onSignIn}>
            {again ? 'Sign in again' : 'Sign in'}
          </Button>
          {again && (
            <Button variant="text" sx={{ minHeight: 48 }} onClick={onStop}>
              Sign out on this device
            </Button>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}

function Pending({ userCode, onReopen, onCancel }: { userCode: string; onReopen(): void; onCancel(): void }): ReactElement {
  return (
    <Card id="account-sign-in" title="Finish signing in in your browser">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>Approve this phone in the browser that opened. Check that it shows this code:</Typography>
        <Typography variant="h5" component="p" sx={{ fontFamily: 'monospace', letterSpacing: 2 }} aria-label="Sign-in code">
          {userCode}
        </Typography>
        <Typography variant="body2" color="text.secondary" role="status">
          Waiting for approval… You can keep playing; this page updates by itself.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="outlined" sx={{ minHeight: 48 }} onClick={onReopen}>
            Open the browser again
          </Button>
          <Button variant="text" sx={{ minHeight: 48 }} onClick={onCancel}>
            Cancel
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}

function SwitchAccount({ account, previous, onUse, onSignOut }: { account: NativeAccount; previous: DeviceAccount; onUse(): void; onSignOut(): void }): ReactElement {
  return (
    <Card id="account-switch" title="Switch player?">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>
          {previous.displayName ?? 'Another player'} plays on this phone. You signed in as {account.displayName ?? 'another account'}.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Each player has their own games, stats and achievements: {account.displayName ?? 'this account'} never sees {previous.displayName ?? 'the other player'}&apos;s,
          which stay on this phone for when they sign in again.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="contained" disableElevation sx={{ minHeight: 48 }} onClick={onUse}>
            Play as {account.displayName ?? 'this account'}
          </Button>
          <Button variant="text" sx={{ minHeight: 48 }} onClick={onSignOut}>
            Sign out
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}

/**
 * Settings → Account in the Android app (#14, docs/accounts.md, "Android"). The
 * same choices as on the web, with the sign-in done natively: Sign in opens the
 * system browser on the platform's device approval page (never the game
 * WebView), the token stays in the native encrypted store, and this page only
 * learns the state and the account's id and name. An expired or revoked session
 * shows "Sign in again" here and nowhere else.
 */
function SwitchPlayer({ name, busy, onSignOut }: { name: string; busy: boolean; onSignOut: () => void }): ReactElement {
  return (
    <Card id="account-switch-player" title="Switch player">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>{name} signs out on this phone, then the next player signs in with their own account.</Typography>
        <Typography variant="body2" color="text.secondary">
          {name}&apos;s games, stats and achievements stay on this phone and come back when {name} signs in again.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="contained" disableElevation sx={{ minHeight: 48 }} disabled={busy} onClick={onSignOut}>
            Sign out {name}
          </Button>
          <Button component={RouterLink} to="/profiles" sx={{ minHeight: 48 }}>
            Cancel
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}

export function NativeAccountPage({ bridge }: { bridge: NativeBridge }): ReactElement {
  const { store } = useProfiles();
  const { account: viewAccount, status } = useBackupView();
  const [session, setSession] = useState<NativeSessionState | null>(null);
  const [deviceAccount, setDeviceAccount] = useState<DeviceAccount | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = useRef(true);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const returnTo = safeNext(searchParams.get('next'));
  /** Opened from "Switch player" (#138): the signed-in player signs out so the next one can sign in. */
  const switching = searchParams.get('switch') === '1';

  const refresh = useCallback(async () => {
    try {
      const next = await nativeSessionState(bridge);
      if (live.current) setSession(next);
    } catch {
      if (live.current) setSession({ state: 'unavailable' });
    }
  }, [bridge]);

  useEffect(() => {
    live.current = true;
    void refresh();
    void readDeviceAccount(store).then((stored) => {
      if (live.current) setDeviceAccount(stored);
    });
    return () => {
      live.current = false;
    };
  }, [refresh, store]);
  useEffect(() => {
    if (viewAccount !== undefined) setDeviceAccount(viewAccount);
  }, [viewAccount]);

  // While the browser approval is pending, ask again now and then, and when the app comes back to the front.
  const pending = session?.state === 'pending';
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => void refresh(), PENDING_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pending, refresh]);

  const [restoring, setRestoring] = useState<{ readonly account: DeviceAccount; skip(): void } | null>(null);

  const adopt = useCallback(
    async (next: DeviceAccount) => {
      // First sign-in of this account here (#139): its backup comes down before the library opens.
      const restoreFirst = await needsRestore(store, next).catch(() => false);
      // A page that has gone (the player left, or a test ended) starts no sync.
      if (!live.current) return;
      if (restoreFirst) {
        const restore = restorePlayer(store, next);
        setRestoring({ account: next, skip: restore.skip });
        await restore.done;
        if (!live.current) return;
        setRestoring(null);
        setDeviceAccount(next);
        return;
      }
      // The account's own profiles are ready before the device plays as it (#138).
      await bindPlayer(store, next).catch(() => undefined);
      await writeDeviceAccount(store, next).catch(() => undefined);
      if (!live.current) return;
      setDeviceAccount(next);
      const runtime = await startSyncRuntime({ store, account: next });
      void runtime.syncNow({ ignoreBackoff: true });
    },
    [store],
  );

  // Signed in: a first sign-in adopts the account, signing in again resumes backup; another account waits for the player.
  const signedInId = session?.state === 'signed-in' ? session.account.accountId : null;
  const deviceKey = deviceAccount === undefined ? 'unread' : (deviceAccount?.accountId ?? 'none');
  useEffect(() => {
    if (session?.state !== 'signed-in' || deviceAccount === undefined) return;
    // Back to where the sign-in screen was (`next`, #137), once this device plays as the account.
    const done = () => {
      if (returnTo !== null && !switching) navigate(returnTo, { replace: true });
    };
    if (deviceAccount === null) void adopt(deviceAccountOf(session.account)).then(done);
    else if (deviceAccount.accountId === session.account.accountId && live.current) {
      void startSyncRuntime({ store, account: deviceAccount })
        .then((runtime) => runtime.syncNow({ ignoreBackoff: true }))
        .then(done);
    }
    // Keyed on who is signed in, not on every state object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedInId, deviceKey, store]);

  const act = async (operation: () => Promise<NativeSessionState>) => {
    setBusy(true);
    setFailed(false);
    try {
      const next = await operation();
      if (live.current) setSession(next);
    } catch {
      if (live.current) setFailed(true);
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const signIn = () => void act(() => nativeSignIn(bridge));
  /** Sign out (unpair): the token is revoked and forgotten; every profile, game and result stays. */
  const signOut = () =>
    void act(async () => {
      const next = await nativeSignOut(bridge);
      await endDeviceBackup(store);
      return next;
    });

  let body: ReactElement;
  if (restoring) body = <Restoring name={restoring.account.displayName ?? 'your account'} onSkip={restoring.skip} />;
  else if (session === null || deviceAccount === undefined) body = <CircularProgress aria-label="Checking your sign-in" />;
  else if (session.state === 'unavailable') body = <Unavailable />;
  else if (session.state === 'pending')
    body = <Pending userCode={session.userCode} onReopen={signIn} onCancel={() => void act(() => nativeCancelSignIn(bridge))} />;
  else if (session.state === 'signed-out')
    body = (
      <SignInOffer
        again={deviceAccount !== null}
        account={deviceAccount}
        server={serverName(session.server)}
        busy={busy}
        failed={failed}
        onSignIn={signIn}
        onStop={() => void endDeviceBackup(store)}
      />
    );
  else if (session.state === 'expired')
    body = (
      <SignInOffer
        again
        account={deviceAccount ?? deviceAccountOf(session.account)}
        busy={busy}
        failed={failed}
        onSignIn={signIn}
        onStop={signOut}
      />
    );
  else if (deviceAccount === null && !switching) body = <CircularProgress aria-label="Getting ready to play" />;
  else if (switching && (!deviceAccount || deviceAccount.accountId === session.account.accountId))
    body = <SwitchPlayer name={session.account.displayName ?? 'this player'} busy={busy} onSignOut={signOut} />;
  else if (deviceAccount && deviceAccount.accountId !== session.account.accountId)
    body = <SwitchAccount account={session.account} previous={deviceAccount} onUse={() => void adopt(deviceAccountOf(session.account))} onSignOut={signOut} />;
  else
    body = (
      <>
        <Card id="account-signed-in" title="Signed in">
          <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
            <Typography>Signed in as {session.account.displayName ?? 'your account'}.</Typography>
            <Typography variant="body2" color="text.secondary">
              Signing out locks Ludexa on this phone until someone signs in. Everything on this device stays.
            </Typography>
            <Button variant="text" sx={{ minHeight: 48 }} disabled={busy} onClick={signOut}>
              Sign out
            </Button>
          </Stack>
        </Card>
        <BackupStatus status={status} />
        <PlayerProfiles />
      </>
    );

  return (
    <Box component="main" id="main" sx={{ minHeight: '100dvh', display: 'flex', justifyContent: 'center', p: { xs: 2, sm: 4 }, bgcolor: 'background.default' }}>
      <Stack spacing={3} sx={{ width: '100%', maxWidth: 560 }}>
        <Box>
          <Button component={RouterLink} to="/settings" startIcon={<ArrowBackRounded aria-hidden />} sx={{ minHeight: 48 }}>
            Settings
          </Button>
        </Box>
        <BrandLogo variant="lockup" size={40} />
        <Typography variant="h4" component="h1">
          Account
        </Typography>
        {body}
      </Stack>
    </Box>
  );
}

export default NativeAccountPage;
