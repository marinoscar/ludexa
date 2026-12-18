/**
 * The Android app's sign-in lifetime (#14, VISION §7.2, docs/accounts.md).
 *
 * The app signs in with the platform's device authorization flow and collects
 * a personal access token (`clientInfo.tokenType: 'pat'`), held natively in
 * `EncryptedSharedPreferences`. It lives `DEVICE_PAT_EXPIRY_DAYS` = 365 days,
 * the same 12 months as the web's refresh token, and the app renews it when
 * online (`POST /api/device-session/renew`), so regular use keeps it alive and
 * a phone left unused for 365 days is signed out.
 *
 * A product rule, set in `config/configuration.ts`: the platform's
 * `DEVICE_PAT_EXPIRY_DAYS` (90 by default) is not read for it.
 */
export const DEVICE_PAT_EXPIRY_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a device credential renewed at `now` expires. */
export function renewedExpiry(now: Date = new Date(), days: number = DEVICE_PAT_EXPIRY_DAYS): Date {
  return new Date(now.getTime() + days * DAY_MS);
}
