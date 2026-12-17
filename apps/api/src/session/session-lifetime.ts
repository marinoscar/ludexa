import type { FastifyInstance } from 'fastify';

/**
 * Ludexa's sign-in lifetime (#13, VISION §7.2, docs/accounts.md).
 *
 * A player who opens the app online at least once in 180 days stays signed
 * in: every refresh rotates the refresh token and the new one lives another
 * 180 days. A token unused for 180 days expires. The access token stays short
 * (the platform's `JWT_ACCESS_TTL_MINUTES`, 15 minutes by default) and lives
 * only in the page's memory.
 *
 * The refresh lifetime is a product rule, not a deployment knob: the
 * platform's generated `.env.example` ships `JWT_REFRESH_TTL_DAYS=14`, which
 * every deployment copies, so the app sets the value itself in
 * `config/configuration.ts` instead of reading that variable.
 */
export const SESSION_REFRESH_TTL_DAYS = 180;

/** The refresh cookie the identity slice sets (`REFRESH_TOKEN_COOKIE`; HttpOnly, `Path=/api/auth`). */
export const REFRESH_COOKIE_NAME = 'refresh_token';

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Rewrites one `Set-Cookie` value so the refresh cookie lives `days` days in
 * the browser. Only a refresh cookie being SET (a value and a positive
 * `Max-Age`) changes: clearing it on sign-out, and every other cookie, pass
 * through untouched.
 */
export function withRefreshCookieLifetime(setCookie: string, days: number, now: Date = new Date()): string {
  if (!setCookie.startsWith(`${REFRESH_COOKIE_NAME}=`)) return setCookie;
  const value = setCookie.slice(REFRESH_COOKIE_NAME.length + 1).split(';', 1)[0] ?? '';
  const maxAge = /;\s*Max-Age=(\d+)/i.exec(setCookie);
  if (value === '' || maxAge === null || Number(maxAge[1]) <= 0) return setCookie;
  const seconds = days * DAY_SECONDS;
  const expires = new Date(now.getTime() + seconds * 1000).toUTCString();
  let next = setCookie.replace(/(;\s*Max-Age=)\d+/i, `$1${seconds}`);
  next = /;\s*Expires=/i.test(next) ? next.replace(/(;\s*Expires=)[^;]*/i, `$1${expires}`) : next;
  return next;
}

/**
 * Makes the browser keep the refresh cookie as long as the server keeps the
 * token. The identity slice stores the token for `jwt.refreshTtlDays` (180
 * here) but writes the cookie with a fixed 14-day `Max-Age`
 * (`REFRESH_TOKEN_COOKIE_OPTIONS`), so without this a player who did not open
 * the app for two weeks would lose a session the server still honours.
 *
 * Workaround in app code until the platform lets an app set the cookie's
 * lifetime (seam request: derive `REFRESH_TOKEN_COOKIE_OPTIONS.maxAge` from
 * `jwt.refreshTtlDays`). Registered after `@fastify/cookie`, so its `onSend`
 * hook runs after the cookie plugin has serialised the header.
 */
export function registerRefreshCookieLifetime(fastify: FastifyInstance, days: number = SESSION_REFRESH_TTL_DAYS): void {
  fastify.addHook('onSend', async (_request, reply, payload) => {
    const header = reply.getHeader('set-cookie');
    if (header === undefined) return payload;
    const values = Array.isArray(header) ? header.map(String) : [String(header)];
    if (!values.some((value) => value.startsWith(`${REFRESH_COOKIE_NAME}=`))) return payload;
    // Fastify appends to `set-cookie` on every `header()` call: clear it, then set the rewritten list.
    reply.removeHeader('set-cookie');
    reply.header('set-cookie', values.map((value) => withRefreshCookieLifetime(value, days)));
    return payload;
  });
}
