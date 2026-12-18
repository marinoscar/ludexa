import type { ReactElement, ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/**
 * Where a sign-in that starts at `/login` with nowhere to return to goes once
 * it succeeds: Settings → Account, which records this device's player (and
 * restores their games, #139), then opens the library.
 *
 * The invitation email (`allowlist.invitation`, #141) links to `APP_URL/login`
 * (the platform builds the link). Without this, an invited player would land
 * on `/`, still see the sign-in screen, and have to sign in a second time.
 */
export const PLAY_AFTER_SIGN_IN = { pathname: '/account', search: '?next=%2F' } as const;

/** True when the location state already says where to return (`state.from`, set by every in-app link to `/login`). */
export function hasReturnTarget(state: unknown): boolean {
  if (typeof state !== 'object' || state === null) return false;
  const from = (state as { from?: unknown }).from;
  return typeof from === 'object' && from !== null && typeof (from as { pathname?: unknown }).pathname === 'string';
}

/** Wraps the packaged login page: a visit with no return target (the invitation's link) returns to play. */
export function LoginRoute({ children }: { children: ReactNode }): ReactElement {
  const location = useLocation();
  if (!hasReturnTarget(location.state)) {
    return <Navigate to={{ pathname: '/login', search: location.search }} replace state={{ from: PLAY_AFTER_SIGN_IN }} />;
  }
  return <>{children}</>;
}
