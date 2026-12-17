import { APP_SLUG } from '@app/shared';
import { PlatformHttpClient, createPlatformApiClient } from '@marinoscar/platform-web/core';

/** Where the API lives: same-origin `/api` unless the build says otherwise. */
export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '/api';

/** The Web Lock every page of the app takes around `POST /auth/refresh` (the client's, and backup sync's). */
export const REFRESH_LOCK_NAME = `${APP_SLUG}-auth-refresh`;

/**
 * The one HTTP client: same-origin `/api`, the refresh cookie, one refresh at a
 * time across tabs. It holds the access token in memory only; the refresh
 * token is the HttpOnly cookie, which no script can read (docs/accounts.md).
 */
export const api = new PlatformHttpClient({
  baseUrl: API_BASE_URL,
  refreshLockName: REFRESH_LOCK_NAME,
});

/** The transport packaged pages use (`PlatformWebHost.api`): the platform's adapter over the same client. */
export const platformApi = createPlatformApiClient(api);
