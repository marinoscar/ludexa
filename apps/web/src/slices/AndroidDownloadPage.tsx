// The self-hosted download page of the Android app (#12): the release this server hosts
// (EAB's android-app slice), for any signed-in user, with EAB's DownloadApkButton (a ten-minute
// signed link; the browser or the phone's package installer downloads the APK natively).
// It lives in the account module: the game-first shell never loads it, never asks for a
// release and never shows an update prompt (no prompt in front of a game, VISION §1.1).
// Routed at `/account/settings/android-app` (its settings card) and `/settings/android-app`,
// the address `ludexa android publish` prints. Runbook: docs/runbooks/android-release.md.
import { APP_NAME } from '@app/shared';
import { useAndroidRelease } from '@marinoscar/platform-web/android-app/headless';
import { DownloadApkButton } from '@marinoscar/platform-web/android-app/ui';
import { Alert, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import type { ReactElement } from 'react';

/** The card and page title. */
export const ANDROID_DOWNLOAD_TITLE = 'Android app';

/** Megabytes, one decimal, from the API's decimal string. */
function megabytes(sizeBytes: string): string {
  const bytes = Number(sizeBytes);
  return Number.isFinite(bytes) && bytes > 0 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : '';
}

export function AndroidDownloadPage(): ReactElement {
  const { release, isLoading, error } = useAndroidRelease();
  return (
    <Stack spacing={2} sx={{ maxWidth: 720 }}>
      <Typography variant="h4" component="h1">
        {ANDROID_DOWNLOAD_TITLE}
      </Typography>
      <Typography color="text.secondary">
        Install {APP_NAME} on an Android phone. Once installed, every game plays offline, with no account.
      </Typography>
      {isLoading && <CircularProgress aria-label="Loading the Android release" />}
      {!isLoading && error !== null && <Alert severity="error">The Android release could not be loaded: {error}</Alert>}
      {!isLoading && error === null && release === null && <Alert severity="info">No Android release is published on this server yet.</Alert>}
      {release !== null && (
        <Paper variant="outlined" component="section" aria-label={`${APP_NAME} for Android ${release.versionName}`} sx={{ p: 2 }}>
          <Stack spacing={1.5} sx={{ alignItems: 'flex-start' }}>
            <Typography variant="h6" component="h2">
              Version {release.versionName}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {[megabytes(release.sizeBytes), `published ${new Date(release.createdAt).toLocaleDateString()}`].filter(Boolean).join(' · ')}
            </Typography>
            {release.notes !== null && release.notes !== '' && <Typography sx={{ whiteSpace: 'pre-wrap' }}>{release.notes}</Typography>}
            <DownloadApkButton release={release} />
            <Typography variant="body2" color="text.secondary">
              Open the downloaded file on the phone and allow installs from your browser if Android asks. A newer version installs over the
              one you have and keeps every save, statistic and setting.
            </Typography>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
