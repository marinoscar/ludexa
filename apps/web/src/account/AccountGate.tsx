import { Box, CircularProgress } from '@mui/material';
import { lazy, Suspense, type ReactElement } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { isNativeApp } from '../native/bridge';

/**
 * The paths the account module owns: sign-in, the account page and its
 * settings, administration, device activation and the OAuth pages (and the
 * sharing slice's public link page, `/s`, when that slice is enabled).
 */
export const ACCOUNT_PATH_PREFIXES = ['/account', '/admin', '/login', '/auth/callback', '/activate', '/oauth', '/s'] as const;

export function isAccountPath(pathname: string): boolean {
  return ACCOUNT_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * The EAB app (sign-in, identity, administration), loaded only when one of its
 * paths is opened. Its chunk holds the API client and `AuthProvider`: the
 * consumer app never imports it, so launching Ludexa sends no request to the
 * API (VISION §4.3; tested in `consumerNoApi.test.tsx`).
 */
const AccountApp = lazy(() => import('./AccountApp'));

/**
 * In the Android app: only Settings → Account, with the native device sign-in
 * (#14). It never loads the EAB module or its API client.
 */
const NativeAccountApp = lazy(() => import('./NativeAccountApp'));

const spinner = (
  <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}>
    <CircularProgress aria-label="Loading" />
  </Box>
);

/** The router's catch-all: an account path loads the account module; anything else goes to the library. */
export function AccountGate(): ReactElement {
  const { pathname } = useLocation();
  if (!isAccountPath(pathname)) return <Navigate to="/" replace />;
  return (
    <Suspense fallback={spinner}>
      {isNativeApp() ? <NativeAccountApp /> : <AccountApp />}
    </Suspense>
  );
}
