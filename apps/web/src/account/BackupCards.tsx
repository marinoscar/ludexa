// The backup cards Settings → Account shows on the web and in the Android app
// (docs/accounts.md): the backup status with "Sync now", and which profiles are
// backed up. They read no session: the account they act for is passed in.
import {
  Alert,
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
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react';

import { useBackupView, type DeviceAccount } from '../services/backup';
import { useProfiles } from '../services/profiles';
import { relativeTime } from '../services/time';
import { getSyncRuntime, startSyncRuntime, unlinkFromOtherAccount } from '../sync/runtime';

export function Card({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactElement {
  return (
    <Paper variant="outlined" component="section" aria-labelledby={id} sx={{ p: { xs: 2, sm: 3 } }}>
      <Typography id={id} variant="h6" component="h2" sx={{ mb: 1.5 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

const STATE_TEXT: Record<SyncStatus['state'], string> = {
  idle: 'Backup is on.',
  syncing: 'Backing up…',
  'paused-signed-out': 'Backup is paused.',
  'paused-unauthorized': 'Sign in again to keep playing and backing up.',
  deferred: 'Backup waits for an app update. Games play as usual.',
  offline: 'The server could not be reached. Backup tries again later; games play as usual.',
  error: 'Backup had a problem and tries again later. Games play as usual.',
};

export function BackupStatus({ status }: { status: SyncStatus | null }): ReactElement {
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
export function ProfileLinks({ account }: { account: DeviceAccount }): ReactElement {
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

