import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { PROFILE_ACCOUNTS_KEY, type SyncStatus } from '@ludexa/cloud-sync';
import type { Profile } from '@ludexa/local-storage';
import { useAuth, type AuthUser } from '@marinoscar/platform-web/identity/headless';
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { BrandLogo } from '../brand/BrandLogo';
import { readDeviceAccount, useBackupView, writeDeviceAccount, type DeviceAccount } from '../services/backup';
import { useProfiles } from '../services/profiles';
import { relativeTime } from '../services/time';
import { endDeviceBackup, getSyncRuntime, startSyncRuntime, unlinkFromOtherAccount } from '../sync/runtime';

/** Where the sign-in page returns to: here. */
const SIGN_IN_STATE = { from: { pathname: '/account', search: '' } };

/** The device account of a signed-in user. */
function deviceAccountOf(user: AuthUser): DeviceAccount {
  return { accountId: user.id, displayName: user.displayName ?? user.email };
}

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactElement {
  return (
    <Paper variant="outlined" component="section" aria-labelledby={id} sx={{ p: { xs: 2, sm: 3 } }}>
      <Typography id={id} variant="h6" component="h2" sx={{ mb: 1.5 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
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

const STATE_TEXT: Record<SyncStatus['state'], string> = {
  idle: 'Backup is on.',
  syncing: 'Backing up…',
  'paused-signed-out': 'Backup is paused.',
  'paused-unauthorized': 'Sign in again to resume backup.',
  deferred: 'Backup waits for an app update. Games play as usual.',
  offline: 'The server could not be reached. Backup tries again later; games play as usual.',
  error: 'Backup had a problem and tries again later. Games play as usual.',
};

function BackupStatus({ status }: { status: SyncStatus | null }): ReactElement {
  const [busy, setBusy] = useState(false);
  const syncNow = async () => {
    setBusy(true);
    try {
      await getSyncRuntime()?.syncNow({ ignoreBackoff: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card id="account-backup" title="Backup">
      <Stack spacing={1.5} sx={{ alignItems: 'flex-start' }}>
        <Typography role="status" data-state={status?.state ?? 'starting'}>
          {status ? STATE_TEXT[status.state] : 'Starting backup…'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {status?.lastSuccessAt ? `Last backed up ${relativeTime(status.lastSuccessAt)}.` : 'Not backed up yet.'}
          {status && status.pending > 0 ? ` ${status.pending} ${status.pending === 1 ? 'change waits' : 'changes wait'} to be backed up.` : ''}
        </Typography>
        <Button variant="outlined" sx={{ minHeight: 48 }} disabled={busy || status?.state === 'syncing'} onClick={() => void syncNow()}>
          Sync now
        </Button>
      </Stack>
    </Card>
  );
}

/** "Back up" a profile: what is uploaded, and the choice to upload what this device already holds. */
function LinkDialog({ profile, onClose, onLink }: { profile: Profile | null; onClose(): void; onLink(uploadExisting: boolean): Promise<void> }): ReactElement {
  const [uploadExisting, setUploadExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={profile !== null} onClose={onClose} aria-labelledby="link-dialog-title">
      <DialogTitle id="link-dialog-title">Back up {profile?.name}?</DialogTitle>
      <DialogContent>
        <DialogContentText component="div">
          <Typography sx={{ mb: 1 }}>
            {profile?.name}&apos;s finished games, achievements and game settings will be uploaded to your account and kept in step with your other devices.
          </Typography>
          <Typography sx={{ mb: 1 }}>
            Games in progress, the profile&apos;s name and this device&apos;s settings stay on this device. Records already in your account are never added twice.
          </Typography>
        </DialogContentText>
        <FormControlLabel
          control={<Checkbox checked={uploadExisting} onChange={(event) => setUploadExisting(event.target.checked)} />}
          label="Also upload what this profile already has on this device"
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ minHeight: 48 }}>
          Cancel
        </Button>
        <Button
          variant="contained"
          disableElevation
          disabled={busy}
          sx={{ minHeight: 48 }}
          onClick={async () => {
            setBusy(true);
            try {
              await onLink(uploadExisting);
            } finally {
              setBusy(false);
            }
          }}
        >
          Back up
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Which local profiles this account backs up: linking, unlinking, and profiles that belong to another account. */
function ProfileLinks({ account }: { account: DeviceAccount }): ReactElement {
  const { store, profiles } = useProfiles();
  const status = useBackupView().status;
  const [owners, setOwners] = useState<Record<string, string> | null>(null);
  const [linking, setLinking] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const map = await store.getSyncMeta(PROFILE_ACCOUNTS_KEY).catch(() => undefined);
    const owners: Record<string, string> = {};
    if (typeof map === 'object' && map !== null) {
      for (const [profileId, accountId] of Object.entries(map)) if (typeof accountId === 'string') owners[profileId] = accountId;
    }
    setOwners(owners);
  }, [store]);

  useEffect(() => {
    void reload();
  }, [reload, status?.lastSuccessAt]);

  const act = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch {
      setError("That couldn't be saved on this device. Try again.");
    }
    await reload();
  };

  const link = async (profile: Profile, uploadExisting: boolean) => {
    const runtime = await startSyncRuntime({ store, account });
    const result = await runtime.client.linkProfile(profile.id, { uploadExisting });
    if (!result.ok) throw new Error(result.reason);
    setLinking(null);
    void runtime.syncNow({ ignoreBackoff: true });
  };

  return (
    <Card id="account-profiles" title="Profiles">
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Only the profiles you choose are backed up. Stopping backs up nothing more and deletes nothing on this device.
      </Typography>
      {error && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {owners === null ? (
        <CircularProgress aria-label="Loading profiles" />
      ) : (
        <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }}>
          {profiles.map((profile) => {
            const owner = owners[profile.id];
            const mine = owner === account.accountId;
            const other = owner !== undefined && !mine;
            return (
              <Paper key={profile.id} component="li" variant="outlined" sx={{ listStyle: 'none', p: 1.5 }} aria-label={profile.name}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
                  <Typography sx={{ fontWeight: 600, mr: 'auto' }}>{profile.name}</Typography>
                  <Chip size="small" variant="outlined" label={mine ? 'Backed up' : other ? 'Another account' : 'This device only'} />
                  {mine && (
                    <Button sx={{ minHeight: 48 }} onClick={() => void act(async () => (await startSyncRuntime({ store, account })).client.unlinkProfile(profile.id))}>
                      Stop backing up
                    </Button>
                  )}
                  {!owner && (
                    <Button variant="outlined" sx={{ minHeight: 48 }} onClick={() => setLinking(profile)}>
                      Back up
                    </Button>
                  )}
                  {other && (
                    <Button sx={{ minHeight: 48 }} onClick={() => void act(() => unlinkFromOtherAccount(store, profile.id, owner))}>
                      Unlink from the other account
                    </Button>
                  )}
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      )}
      <LinkDialog
        profile={linking}
        onClose={() => setLinking(null)}
        onLink={(uploadExisting) => act(() => link(linking!, uploadExisting))}
      />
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
