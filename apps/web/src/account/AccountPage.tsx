import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import { Box, Button, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import { useAuth } from '@marinoscar/platform-web/identity/headless';
import type { ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { BrandLogo } from '../brand/BrandLogo';

/**
 * Settings → Account (`/account`). Signing in is optional: it only backs up
 * progress. Signed out, it offers sign-in; signed in, it links to the account
 * settings. Optional sign-in, linking profiles and sync arrive with #13.
 */
export function AccountPage(): ReactElement {
  const { user, isLoading } = useAuth();
  return (
    <Box component="main" id="main" sx={{ minHeight: '100dvh', display: 'flex', justifyContent: 'center', p: { xs: 2, sm: 4 }, bgcolor: 'background.default' }}>
      <Stack spacing={3} sx={{ width: '100%', maxWidth: 520 }}>
        <Box>
          <Button component={RouterLink} to="/settings" startIcon={<ArrowBackRounded aria-hidden />} sx={{ minHeight: 48 }}>
            Settings
          </Button>
        </Box>
        <BrandLogo variant="lockup" size={40} />
        <Typography variant="h4" component="h1">
          Account
        </Typography>
        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
          {isLoading ? (
            <CircularProgress aria-label="Checking your sign-in" />
          ) : user ? (
            <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
              <Typography>Signed in{` as ${user.displayName ?? user.email}`}.</Typography>
              <Button component={RouterLink} to="/account/settings" variant="contained" disableElevation sx={{ minHeight: 48 }}>
                Account settings
              </Button>
            </Stack>
          ) : (
            <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
              <Typography>Sign in to back up your progress (optional).</Typography>
              <Typography variant="body2" color="text.secondary">
                Every game plays without an account. Your profiles and saves stay on this device either way.
              </Typography>
              <Button component={RouterLink} to="/login" variant="contained" disableElevation sx={{ minHeight: 48 }}>
                Sign in
              </Button>
            </Stack>
          )}
        </Paper>
      </Stack>
    </Box>
  );
}
