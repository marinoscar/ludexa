// The backup cards Settings → Account shows on the web and in the Android app
// (docs/accounts.md): the backup status with "Sync now", and the player's
// profiles, all backed up to their account (#138). They read no session.
import { Box, Button, Chip, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import type { SyncStatus } from '@ludexa/cloud-sync';
import { useState, type ReactElement, type ReactNode } from 'react';

import { useProfiles } from '../services/profiles';
import { relativeTime } from '../services/time';
import { getSyncRuntime } from '../sync/runtime';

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

/**
 * The player's profiles (#138: players are accounts). Every profile of the
 * signed-in account is backed up to it; there is nothing to link or unlink.
 * Another player's profiles on this device are never listed here.
 */
export function PlayerProfiles(): ReactElement {
  const { profiles } = useProfiles();
  return (
    <Card id="account-profiles" title="Your profiles">
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Finished games, achievements and game settings are backed up to your account. Games in progress and this device&apos;s settings stay on this device.
      </Typography>
      <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }}>
        {profiles.map((profile) => (
          <Paper key={profile.id} component="li" variant="outlined" sx={{ listStyle: 'none', p: 1.5 }} aria-label={profile.name}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
              <Typography sx={{ fontWeight: 600, mr: 'auto' }}>{profile.name}</Typography>
              <Chip size="small" variant="outlined" label="Backed up" />
            </Stack>
          </Paper>
        ))}
      </Stack>
    </Card>
  );
}

/**
 * The download of a player's games on a first sign-in (#139): progress and a
 * Skip that plays now while the download goes on in the background.
 */
export function Restoring({ name, onSkip }: { name: string; onSkip(): void }): ReactElement {
  return (
    <Card id="account-restoring" title="Getting your games">
      <Stack spacing={2} sx={{ alignItems: 'stretch' }}>
        <Typography>Bringing {name}&apos;s games, stats and achievements to this device.</Typography>
        <LinearProgress aria-label={`Getting ${name}'s games`} />
        <Typography variant="body2" color="text.secondary">
          You can play now: anything still coming shows up in Profiles when it arrives.
        </Typography>
        <Box>
          <Button variant="outlined" sx={{ minHeight: 48 }} onClick={onSkip}>
            Skip and play now
          </Button>
        </Box>
      </Stack>
    </Card>
  );
}
