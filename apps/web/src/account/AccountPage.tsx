import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { useAuth, type AuthUser } from '@marinoscar/platform-web/identity/headless';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { BrandLogo } from '../brand/BrandLogo';
import { readDeviceAccount, useBackupView, writeDeviceAccount, type DeviceAccount } from '../services/backup';
import { useProfiles } from '../services/profiles';
import { endDeviceBackup, startSyncRuntime } from '../sync/runtime';
import { BackupStatus, Card, ProfileLinks } from './BackupCards';

/** Where the sign-in page returns to: here. */
const SIGN_IN_STATE = { from: { pathname: '/account', search: '' } };

/** The device account of a signed-in user. */
function deviceAccountOf(user: AuthUser): DeviceAccount {
  return { accountId: user.id, displayName: user.displayName ?? user.email };
}

function SignInButton({ again = false }: { again?: boolean }): ReactElement {
  return (
    <Button component={RouterLink} to="/login" state={SIGN_IN_STATE} variant="contained" disableElevation sx={{ minHeight: 48 }}>
      {again ? 'Sign in again' : 'Sign in'}
    </Button>
  );
}

/** Signed out, never set up on this device: the optional offer. */
function SignedOut(): ReactElement {
  return (
    <Card id="account-sign-in" title="Back up your progress">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>Sign in to back up your progress (optional).</Typography>
        <Typography variant="body2" color="text.secondary">
          Every game plays without an account. Your profiles and saves stay on this device either way. You stay signed in on this device as long as you open
          Ludexa online at least once every 6 months.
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
    <Card id="account-sign-in" title="Backup is paused">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>Sign in again to resume backup{account.displayName ? ` for ${account.displayName}` : ''}.</Typography>
        <Typography variant="body2" color="text.secondary">
          Your games, saves and progress on this device are not affected. Changes wait on this device and are backed up after you sign in.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <SignInButton again />
          <Button variant="text" sx={{ minHeight: 48 }} onClick={() => void endDeviceBackup(store)}>
            Stop backup on this device
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}

/** Signed in as another account than the one this device backs up with: switching is explicit. */
function SwitchAccount({ user, previous, onUse }: { user: AuthUser; previous: DeviceAccount; onUse(): void }): ReactElement {
  const { logout } = useAuth();
  return (
    <Card id="account-switch" title="Switch account?">
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Typography>
          This device backs up with {previous.displayName ?? 'another account'}. You signed in as {user.displayName ?? user.email}.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Profiles backed up with the other account stay with it: this account never receives their data. You choose which profiles to back up with this
          account.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="contained" disableElevation sx={{ minHeight: 48 }} onClick={onUse}>
            Use this account
          </Button>
          <Button variant="text" sx={{ minHeight: 48 }} onClick={() => void logout()}>
            Sign out
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}

function SignedIn({ user, account }: { user: AuthUser; account: DeviceAccount }): ReactElement {
  const { logout } = useAuth();
  const { status } = useBackupView();
  return (
    <>
      <Card id="account-signed-in" title="Signed in">
        <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
          <Typography>Signed in as {user.displayName ?? user.email}.</Typography>
          <Typography variant="body2" color="text.secondary">
            Signing out stops backup. Everything on this device stays.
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
      <ProfileLinks account={account} />
    </>
  );
}

/**
 * Settings → Account (`/account`): the only place sign-in starts (docs/accounts.md).
 * Signing in is optional and only adds backup. Signed out it offers sign-in;
 * signed in it shows backup and which profiles are backed up; after the
 * session ended it says "Sign in again" here, and nowhere in front of a game.
 */
export function AccountPage(): ReactElement {
  const { user, isLoading } = useAuth();
  const { store } = useProfiles();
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

  const adoptAccount = useCallback(
    async (next: DeviceAccount) => {
      await writeDeviceAccount(store, next).catch(() => undefined);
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
    if (deviceAccount === null) void adoptAccount(deviceAccountOf(user));
    else if (deviceAccount.accountId === user.id) {
      void startSyncRuntime({ store, account: deviceAccount }).then((runtime) => runtime.syncNow({ ignoreBackoff: true }));
    }
    // Keyed on who is signed in, not on every render of `user`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, signedInId, deviceKey, store]);

  let body: ReactElement;
  if (isLoading || deviceAccount === undefined) body = <CircularProgress aria-label="Checking your sign-in" />;
  else if (!user) body = deviceAccount ? <SessionEnded account={deviceAccount} /> : <SignedOut />;
  else if (deviceAccount && deviceAccount.accountId !== user.id)
    body = <SwitchAccount user={user} previous={deviceAccount} onUse={() => void adoptAccount(deviceAccountOf(user))} />;
  else body = <SignedIn user={user} account={deviceAccount ?? deviceAccountOf(user)} />;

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
