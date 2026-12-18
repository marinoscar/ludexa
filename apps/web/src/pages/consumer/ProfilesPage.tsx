import { Alert, Box, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material';
import type { Profile } from '@ludexa/local-storage';
import { useState, type FormEvent, type ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { useProfiles } from '../../services/profiles';

export const MAX_PROFILE_NAME = 40;

function validName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'Enter a name.';
  if (trimmed.length > MAX_PROFILE_NAME) return `Use at most ${MAX_PROFILE_NAME} characters.`;
  return null;
}

function ProfileRow({ profile, active, renameLabel }: { profile: Profile; active: boolean; renameLabel: string }): ReactElement {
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
            label={renameLabel === 'Rename' ? `New name for ${profile.name}` : `Name shown on this device for ${profile.name}`}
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
          <Button onClick={() => setEditing(true)} aria-label={`${renameLabel} ${profile.name}`} sx={{ minHeight: 48 }}>
            {renameLabel}
          </Button>
        </Box>
      )}
    </Paper>
  );
}

/**
 * The player's profiles (#138: players are accounts). Signed in, the page lists
 * the account's own profiles (switch among them, change the name shown on this
 * device) and offers Switch player: another player signs in with their own
 * account. A device with no player yet (the Android app until #140) keeps the
 * local profiles: add, rename and switch.
 */
export function ProfilesPage(): ReactElement {
  const { profiles, activeProfile, player } = useProfiles();
  return (
    <Stack spacing={3}>
      <Typography variant="h4" component="h1">
        Profiles
      </Typography>
      {player ? (
        <Typography color="text.secondary">
          Playing as {player.displayName ?? 'your account'}. Your games, stats and achievements belong to your account and are backed up to it.
        </Typography>
      ) : (
        <Typography color="text.secondary">Everyone who plays on this device can have a profile with their own games and stats.</Typography>
      )}
      <Stack component="ul" spacing={1.5} sx={{ p: 0, m: 0 }} aria-label={player ? 'Your profiles' : 'Profiles on this device'}>
        {profiles.map((profile) => (
          <ProfileRow key={profile.id} profile={profile} active={profile.id === activeProfile.id} renameLabel={player ? 'Change name' : 'Rename'} />
        ))}
      </Stack>
      {player ? <SwitchPlayer name={player.displayName} /> : <AddProfile />}
    </Stack>
  );
}

/** Another player signs in with their own account; this player's games stay on the device, theirs. */
function SwitchPlayer({ name }: { name: string | null }): ReactElement {
  return (
    <Paper variant="outlined" component="section" aria-labelledby="switch-player-heading" sx={{ p: 2 }}>
      <Typography id="switch-player-heading" variant="h6" component="h2" sx={{ mb: 1 }}>
        Someone else wants to play?
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Each player signs in with their own account.{' '}
        {name ? `${name}'s games stay on this device and come back when ${name} signs in again.` : 'Your games stay on this device and come back when you sign in again.'}
      </Typography>
      <Button component={RouterLink} to={SWITCH_PLAYER_PATH} variant="outlined" sx={{ minHeight: 48 }}>
        Switch player
      </Button>
    </Paper>
  );
}

/** Where Switch player goes: Settings → Account, which signs this player out and in as another (#138). */
export const SWITCH_PLAYER_PATH = '/account?switch=1&next=%2F';

/** A device with no player yet: local profiles, as before accounts (#138). */
function AddProfile(): ReactElement {
  const { createProfile } = useProfiles();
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
    <>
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
        Profiles stay on this device.
      </Alert>
    </>
  );
}
