import { Box, CircularProgress } from '@mui/material';
import type { ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { getNativeBridge } from '../native/bridge';
import { ProfilesProvider } from '../services/profiles';
import { NativeAccountPage } from './NativeAccountPage';

const spinner = (
  <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}>
    <CircularProgress aria-label="Loading" />
  </Box>
);

/**
 * The Android app's account module (#14): only Settings → Account, with the
 * native device sign-in. The EAB sign-in, account settings and administration
 * pages need the API in the page, which the bundled runtime never has; the
 * player approves the phone on the API's own site in the system browser
 * instead. Every other account path comes back here.
 */
export default function NativeAccountApp(): ReactElement {
  const bridge = getNativeBridge();
  if (!bridge) return <Navigate to="/" replace />;
  return (
    <Routes>
      <Route
        path="/account"
        element={
          <ProfilesProvider fallback={spinner}>
            <NativeAccountPage bridge={bridge} />
          </ProfilesProvider>
        }
      />
      <Route path="*" element={<Navigate to="/account" replace />} />
    </Routes>
  );
}
