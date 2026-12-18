import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { useAuth, type AuthUser } from '@marinoscar/platform-web/identity/headless';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { BrandLogo } from '../brand/BrandLogo';
import { readDeviceAccount, useBackupView, writeDeviceAccount, type DeviceAccount } from '../services/backup';
import { bindPlayer } from '../services/players';
import { useProfiles } from '../services/profiles';
import { endDeviceBackup, startSyncRuntime } from '../sync/runtime';
import { BackupStatus, Card, PlayerProfiles, Restoring } from './BackupCards';
import { needsRestore, restorePlayer } from './restore';

/**
 * Where to go once this device is signed in (`/account?next=/`, from the
 * sign-in screen, #137): an in-app path only, never another origin.
 */
export function safeNext(value: string | null): string | null {
  return value !== null && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : null;
}

/** The device account of a signed-in user. */
function deviceAccountOf(user: AuthUser): DeviceAccount {
  return { accountId: user.id, displayName: user.displayName ?? user.email };
}

function SignInButton({ again = false }: { again?: boolean }): ReactElement {
  // The sign-in page returns here, with the same `next`.
  const { search } = useLocation();
  return (
    <Button component={RouterLink} to="/login" state={{ from: { pathname: '/account', search } }} variant="contained" disableElevation sx={{ minHeight: 48 }}>
      {again ? 'Sign in again' : 'Sign in'}
    </Button>
  );
}

/** Signed out, never set up on this device: sign in to play (#137). */
function SignedOut(): ReactElement {
  return (
    <Card id="account-sign-in" title="Sign in to play">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>Ludexa is for invited players. Sign in with the account you were invited with.</Typography>
        <Typography variant="body2" color="text.secondary">
          This device needs the internet once, to sign in. After that, games play offline and your progress is backed up to your account. You stay signed in
          on this device as long as you open Ludexa online at least once a year.
        </Typography>
        <SignInButton />
      </Stack>
    </Card>
  );
}

/** The device backs up with an account but the session ended (expired, revoked or signed out elsewhere): backup is paused. */
function SessionEnded({ account }: { account: DeviceAccount }): ReactElement {
  const { store } = useProfiles();
  return (
    <Card id="account-sign-in" title="Sign in again to keep playing">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>Sign in again{account.displayName ? ` as ${account.displayName}` : ''} to keep playing and backing up.</Typography>
        <Typography variant="body2" color="text.secondary">
          Your games, saves and progress on this device are kept. Changes wait on this device and are backed up after you sign in.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <SignInButton again />
          <Button variant="text" sx={{ minHeight: 48 }} onClick={() => void endDeviceBackup(store)}>
            Sign out on this device
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}

/** Signed in as another account than the device's player: playing as it is explicit (#138: players are accounts). */
function SwitchAccount({ user, previous, onUse }: { user: AuthUser; previous: DeviceAccount; onUse(): void }): ReactElement {
  const { logout } = useAuth();
  const name = user.displayName ?? user.email;
  return (
    <Card id="account-switch" title="Switch player?">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>
          {previous.displayName ?? 'Another player'} plays on this device. You signed in as {name}.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Each player has their own games, stats and achievements: {name} never sees {previous.displayName ?? 'the other player'}&apos;s, which stay on this
          device for when they sign in again.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="contained" disableElevation sx={{ minHeight: 48 }} onClick={onUse}>
            Play as {name}
          </Button>
          <Button variant="text" sx={{ minHeight: 48 }} onClick={() => void logout()}>
            Sign out
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}

/**
 * Switch player (#138), from the Profiles page (`?switch=1`): this player signs
 * out on this device, keeping everything, and another signs in.
 */
function SwitchPlayer({ user }: { user: AuthUser }): ReactElement {
  const { logout } = useAuth();
  const name = user.displayName ?? user.email;
  return (
    <Card id="account-switch-player" title="Switch player">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>{name} signs out on this device, then the next player signs in with their own account.</Typography>
        <Typography variant="body2" color="text.secondary">
          {name}&apos;s games, stats and achievements stay on this device and come back when {name} signs in again.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="contained" disableElevation sx={{ minHeight: 48 }} onClick={() => void logout()}>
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

function SignedIn({ user }: { user: AuthUser }): ReactElement {
  const { logout } = useAuth();
  const { status } = useBackupView();
  return (
    <>
      <Card id="account-signed-in" title="Signed in">
        <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
          <Typography>Signed in as {user.displayName ?? user.email}.</Typography>
          <Typography variant="body2" color="text.secondary">
            Signing out locks Ludexa on this device until a player signs in. Everything on this device stays.
          </Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            <Button component={RouterLink} to="/account/settings" variant="outlined" sx={{ minHeight: 48 }}>
              Account settings
            </Button>
            <Button variant="text" sx={{ minHeight: 48 }} onClick={() => void logout()}>
              Sign out
            </Button>
          </Stack>
        </Stack>
      </Card>
      <BackupStatus status={status} />
      <PlayerProfiles />
    </>
  );
}

/**
 * Settings → Account (`/account`): the only place sign-in starts (docs/accounts.md).
 * Signing in is required to play (#137): signed out it asks for sign-in and,
 * from the sign-in screen (`?next=/`), returns there once signed in; signed in
 * it shows backup and which profiles are backed up; after the session ended it
 * says "Sign in again" here, and nowhere in front of a running game.
 */
export function AccountPage(): ReactElement {
  const { user, isLoading } = useAuth();
  const { store } = useProfiles();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeNext(searchParams.get('next'));
  const switching = searchParams.get('switch') === '1';
  const { account } = useBackupView();
  const [deviceAccount, setDeviceAccount] = useState<DeviceAccount | null | undefined>(undefined);

  // The device's account, read once (the consumer app may not have read it yet), then followed.
  useEffect(() => {
    let live = true;
    void readDeviceAccount(store).then((stored) => {
      if (live) setDeviceAccount(stored);
    });
    return () => {
      live = false;
    };
  }, [store]);
  useEffect(() => {
    if (account !== undefined) setDeviceAccount(account);
  }, [account]);

  const [restoring, setRestoring] = useState<{ readonly account: DeviceAccount; skip(): void } | null>(null);

  // A page that has gone (the player navigated away) starts no sync: the work it began
  // finishes, but it must not stop a sync another page started since.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const adoptAccount = useCallback(
    async (next: DeviceAccount) => {
      // First sign-in of this account here (#139): its backup comes down before the library opens.
      const restoreFirst = await needsRestore(store, next).catch(() => false);
      if (!mounted.current) return;
      if (restoreFirst) {
        const restore = restorePlayer(store, next);
        setRestoring({ account: next, skip: restore.skip });
        await restore.done;
        setRestoring(null);
        setDeviceAccount(next);
        return;
      }
      // The account's profiles first (#138), so its first backup already holds them.
      await bindPlayer(store, next).catch(() => undefined);
      await writeDeviceAccount(store, next).catch(() => undefined);
      if (!mounted.current) return;
      setDeviceAccount(next);
      const runtime = await startSyncRuntime({ store, account: next });
      void runtime.syncNow({ ignoreBackoff: true });
    },
    [store],
  );

  // Signed in from here: this device backs up with the account (a first sign-in),
  // or resumes backup for it (signed in again). Another account waits for the player's choice.
  const signedInId = user?.id;
  const deviceKey = deviceAccount === undefined ? 'unread' : (deviceAccount?.accountId ?? 'none');
  useEffect(() => {
    if (isLoading || !user || deviceAccount === undefined) return;
    // Back to where the sign-in screen was (`next`), once this device plays as the account.
    const done = () => {
      if (next !== null && !switching) navigate(next, { replace: true });
    };
    if (deviceAccount === null) void adoptAccount(deviceAccountOf(user)).then(done);
    else if (deviceAccount.accountId === user.id && mounted.current) {
      void startSyncRuntime({ store, account: deviceAccount })
        .then((runtime) => runtime.syncNow({ ignoreBackoff: true }))
        .then(done);
    }
    // Keyed on who is signed in, not on every render of `user`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, signedInId, deviceKey, store]);

  let body: ReactElement;
  if (restoring) body = <Restoring name={restoring.account.displayName ?? 'your account'} onSkip={restoring.skip} />;
  else if (isLoading || deviceAccount === undefined) body = <CircularProgress aria-label="Checking your sign-in" />;
  else if (!user) body = deviceAccount ? <SessionEnded account={deviceAccount} /> : <SignedOut />;
  // Signed in, and the device about to play as the account (or deciding whether to restore first).
  else if (deviceAccount === null) body = <CircularProgress aria-label="Getting ready to play" />;
  else if (deviceAccount.accountId !== user.id)
    body = <SwitchAccount user={user} previous={deviceAccount} onUse={() => void adoptAccount(deviceAccountOf(user))} />;
  else if (switching) body = <SwitchPlayer user={user} />;
  else body = <SignedIn user={user} />;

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
