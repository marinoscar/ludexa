import { Alert, Box, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material';
import type { Profile } from '@ludexa/local-storage';
import { useState, type FormEvent, type ReactElement } from 'react';

import { useProfiles } from '../../services/profiles';

export const MAX_PROFILE_NAME = 40;

function validName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'Enter a name.';
  if (trimmed.length > MAX_PROFILE_NAME) return `Use at most ${MAX_PROFILE_NAME} characters.`;
  return null;
}

function ProfileRow({ profile, active }: { profile: Profile; active: boolean }): ReactElement {
  const { switchProfile, renameProfile } = useProfiles();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(profile.name);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problem = validName(name);
    if (problem) return setError(problem);
    try {
      await renameProfile(profile.id, name);
      setEditing(false);
      setError(null);
    } catch {
      setError("The name couldn't be saved. Try again.");
    }
  };
  return (
    <Paper component="li" variant="outlined" sx={{ listStyle: 'none', p: 2 }} aria-current={active ? 'true' : undefined}>
      {editing ? (
        <Box component="form" onSubmit={save} sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <TextField
            autoFocus
            size="small"
            label={`New name for ${profile.name}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={error !== null}
            helperText={error ?? ' '}
            slotProps={{ htmlInput: { maxLength: MAX_PROFILE_NAME + 10 } }}
            sx={{ flex: 1, minWidth: 180 }}
          />
          <Button type="submit" variant="contained" disableElevation sx={{ minHeight: 48 }}>
            Save
          </Button>
          <Button
            onClick={() => {
              setEditing(false);
              setName(profile.name);
              setError(null);
            }}
            sx={{ minHeight: 48 }}
          >
            Cancel
          </Button>
        </Box>
      ) : (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, flex: 1, minWidth: 120, overflowWrap: 'anywhere' }}>
            {profile.name}
          </Typography>
          {active && <Chip label="Playing now" color="primary" size="small" />}
          {!active && (
            <Button variant="outlined" onClick={() => void switchProfile(profile.id)} aria-label={`Switch to ${profile.name}`} sx={{ minHeight: 48 }}>
              Switch
            </Button>
          )}
          <Button onClick={() => setEditing(true)} aria-label={`Rename ${profile.name}`} sx={{ minHeight: 48 }}>
            Rename
          </Button>
        </Box>
      )}
    </Paper>
  );
}

/** Local profiles: each keeps its own saves, results and settings on this device. No account needed. */
export function ProfilesPage(): ReactElement {
  const { profiles, activeProfile, createProfile } = useProfiles();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const problem = validName(name);
    if (problem) return setError(problem);
    try {
      // One update: the new profile appears already active (never as a row with a Switch button).
      await createProfile(name, { activate: true });
      setName('');
      setError(null);
    } catch {
      setError("The profile couldn't be created. Try again.");
    }
  };
  return (
    <Stack spacing={3}>
      <Typography variant="h4" component="h1">
        Profiles
      </Typography>
      <Typography color="text.secondary">Everyone who plays on this device can have a profile with their own games and stats.</Typography>
      <Stack component="ul" spacing={1.5} sx={{ p: 0, m: 0 }} aria-label="Profiles on this device">
        {profiles.map((profile) => (
          <ProfileRow key={profile.id} profile={profile} active={profile.id === activeProfile.id} />
        ))}
      </Stack>
      <Paper variant="outlined" component="section" aria-labelledby="new-profile-heading" sx={{ p: 2 }}>
        <Typography id="new-profile-heading" variant="h6" component="h2" sx={{ mb: 1.5 }}>
          Add a profile
        </Typography>
        <Box component="form" onSubmit={add} sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <TextField
            size="small"
            label="Name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={error !== null}
            helperText={error ?? ' '}
            sx={{ flex: 1, minWidth: 180 }}
          />
          <Button type="submit" variant="contained" disableElevation sx={{ minHeight: 48 }}>
            Add
          </Button>
        </Box>
      </Paper>
      <Alert severity="info" variant="outlined">
        Profiles stay on this device until you back them up in Settings → Account.
      </Alert>
    </Stack>
  );
}
