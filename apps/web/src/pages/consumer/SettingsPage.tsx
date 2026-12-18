import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import { APP_NAME } from '@app/shared';
import { List, ListItemButton, ListItemText, Paper, Stack, Typography } from '@mui/material';
import type { ReactElement, ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { backupSummary, useBackupView } from '../../services/backup';
import { useProfiles } from '../../services/profiles';
import { ThemeModeSetting } from '../../theme';

/** The app version (root package.json), injected by vite.config.ts. */
export const APP_VERSION: string = __APP_VERSION__;

/** The short commit this build came from (7 characters), or `null` when unknown; injected by vite.config.ts. */
export const APP_COMMIT: string | null = __APP_COMMIT__;

/** Settings → About's first line: `Ludexa 0.1.0 · build abc1234`, without the build part when the commit is unknown. */
export function aboutLine(name: string, version: string, commit: string | null): string {
  return commit ? `${name} ${version} · build ${commit}` : `${name} ${version}`;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactElement {
  return (
    <Paper variant="outlined" component="section" aria-labelledby={id} sx={{ p: 2 }}>
      <Typography id={id} variant="h6" component="h2" sx={{ mb: 1 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

/**
 * The consumer settings: appearance, profile, account and about. Opening
 * Account is the only way into the sign-in code: until then the app has made
 * no request to the API (it loads lazily, on `/account`).
 */
export function SettingsPage(): ReactElement {
  const { activeProfile: profile, player } = useProfiles();
  const backup = useBackupView();
  return (
    <Stack spacing={2}>
      <Typography variant="h4" component="h1">
        Settings
      </Typography>
      <Section id="settings-appearance" title="Appearance">
        <ThemeModeSetting />
      </Section>
      <Section id="settings-profile" title="Profile">
        <List disablePadding>
          <ListItemButton component={RouterLink} to="/profiles" sx={{ minHeight: 48, borderRadius: 1 }}>
            <ListItemText primary={profile.name} secondary={player ? 'Your profile, or switch player' : 'Switch, add or rename profiles'} />
            <ChevronRightRounded aria-hidden />
          </ListItemButton>
        </List>
      </Section>
      <Section id="settings-account" title="Account">
        <List disablePadding>
          <ListItemButton component={RouterLink} to="/account" sx={{ minHeight: 48, borderRadius: 1 }}>
            {/* The only place backup speaks up ("Sign in again"): never in front of a game. */}
            <ListItemText primary="Account" secondary={backupSummary(backup)} />
            <ChevronRightRounded aria-hidden />
          </ListItemButton>
        </List>
      </Section>
      <Section id="settings-about" title="About">
        <Typography>{aboutLine(APP_NAME, APP_VERSION, APP_COMMIT)}</Typography>
        <Typography variant="body2" color="text.secondary">
          Every game plays on this device, with or without a connection. No ads, no tracking.
        </Typography>
      </Section>
    </Stack>
  );
}
