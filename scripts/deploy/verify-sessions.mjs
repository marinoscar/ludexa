#!/usr/bin/env node
// Verifies a deployment's session settings THROUGH ITS API (#16): the web
// sign-in and the Android device sign-in both last 365 days.
//
//   BASE_URL=https://<address> REFRESH_TOKEN=<refresh_token cookie value> \
//     node scripts/deploy/verify-sessions.mjs
//
// REFRESH_TOKEN is the HttpOnly `refresh_token` cookie of a fresh sign-in of an
// ADMINISTRATOR (the system-settings read needs `system_settings:read`). Sign
// in in a private window, copy the cookie from the browser's developer tools
// (Application -> Cookies, path /api/auth), CLOSE THE WINDOW, then run this:
// the first step rotates the token, so the window's copy is spent, and a spent
// token presented again revokes every session of the account (reuse
// detection). The token is never printed.
//
// Checks, each printed as ok/FAIL:
//   1. POST /api/auth/refresh rotates the token and sets a refresh cookie with
//      Max-Age 31536000 (365 days), Path=/api/auth, HttpOnly, SameSite=Lax.
//   2. GET /api/auth/me answers with the new access token.
//   3. GET /api/system-settings reports security.refreshTtlDays = 365.
//   4. The Android device flow (POST /api/auth/device/code with tokenType
//      "pat", approved by this account, collected at /api/auth/device/token)
//      issues a personal access token expiring 365 days from now, and
//      POST /api/device-session/renew renews it to 365 days.
//   5. The test sign-in route does not exist on the deployment (404).
//   6. Failure path: a request without a token is refused (401), a made-up
//      refresh token is refused (401).
// The device credential it creates is revoked at the end (DELETE /api/pat/:id).
// Exit 0 when every check passes, 1 otherwise, 2 on a usage error.
const BASE = (process.env.BASE_URL ?? '').replace(/\/$/, '');
const REFRESH = process.env.REFRESH_TOKEN ?? '';
if (!/^https?:\/\//.test(BASE) || REFRESH === '') {
  console.error('Usage: BASE_URL=https://<address> REFRESH_TOKEN=<cookie value> node scripts/deploy/verify-sessions.mjs');
  process.exit(2);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_DAYS = 365;
const failures = [];
const evidence = {};
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};
/** Whether an ISO time is `days` days from now, within a minute. */
const isDaysFromNow = (iso, days) => Math.abs(new Date(iso).getTime() - (Date.now() + days * DAY_MS)) < 60_000;

async function call(method, path, { token, cookie, body } = {}) {
  const headers = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, json, setCookie: res.headers.getSetCookie?.() ?? [] };
}

// 1. Refresh: rotation and the cookie's 365-day lifetime.
const refreshed = await call('POST', '/api/auth/refresh', { cookie: `refresh_token=${REFRESH}` });
const access = refreshed.json?.data?.accessToken ?? refreshed.json?.accessToken;
check(refreshed.status === 200 && typeof access === 'string', `refresh: POST /api/auth/refresh answers 200 with an access token (got ${refreshed.status})`);
const cookie = refreshed.setCookie.find((c) => c.startsWith('refresh_token='));
const maxAge = Number(/;\s*Max-Age=(\d+)/i.exec(cookie ?? '')?.[1]);
evidence.refreshCookie = cookie ? cookie.replace(/^refresh_token=[^;]*/, 'refresh_token=<redacted>') : null;
check(maxAge === SESSION_DAYS * 24 * 60 * 60, `refresh: the rotated refresh cookie lives ${SESSION_DAYS} days (Max-Age ${maxAge})`);
check(/;\s*Path=\/api\/auth/i.test(cookie ?? '') && /;\s*HttpOnly/i.test(cookie ?? '') && /;\s*SameSite=Lax/i.test(cookie ?? ''), 'refresh: the cookie is HttpOnly, SameSite=Lax, Path=/api/auth');
if (BASE.startsWith('https://')) check(/;\s*Secure/i.test(cookie ?? ''), 'refresh: the cookie is Secure');

if (typeof access === 'string') {
  // 2. Who am I.
  const me = await call('GET', '/api/auth/me', { token: access });
  check(me.status === 200, `me: GET /api/auth/me answers 200 (got ${me.status})`);

  // 3. The session policy the API reports.
  const settings = await call('GET', '/api/system-settings', { token: access });
  const security = settings.json?.data?.security ?? settings.json?.security;
  evidence.security = security ?? null;
  check(settings.status === 200 && security?.refreshTtlDays === SESSION_DAYS, `settings: GET /api/system-settings reports security.refreshTtlDays = ${security?.refreshTtlDays} (status ${settings.status})`);

  // 4. The Android device flow: a 365-day personal access token, renewed to 365 days.
  const code = await call('POST', '/api/auth/device/code', { body: { clientInfo: { tokenType: 'pat', deviceName: 'Deploy check', platform: 'android' } } });
  const { deviceCode, userCode } = code.json?.data ?? {};
  check(code.status === 200 && Boolean(deviceCode), `device: POST /api/auth/device/code answers 200 (got ${code.status})`);
  if (deviceCode) {
    const approve = await call('POST', '/api/auth/device/authorize', { token: access, body: { userCode, approve: true } });
    check(approve.status === 200, `device: the signed-in account approves the code (got ${approve.status})`);
    let token;
    for (let attempt = 0; attempt < 8 && !token; attempt += 1) {
      const polled = await call('POST', '/api/auth/device/token', { body: { deviceCode } });
      if (polled.status === 200) token = polled.json?.data;
      else await new Promise((done) => setTimeout(done, 6_000));
    }
    check(token?.accessToken?.startsWith('pat_') === true, 'device: the device collects a personal access token (pat_...)');
    if (token?.accessToken) {
      evidence.devicePatExpiresAt = token.expiresAt;
      check(isDaysFromNow(token.expiresAt, SESSION_DAYS), `device: the token expires ${SESSION_DAYS} days from now (${token.expiresAt})`);
      const renewed = await call('POST', '/api/device-session/renew', { token: token.accessToken });
      evidence.deviceRenewExpiresAt = renewed.json?.data?.expiresAt ?? null;
      check(renewed.status === 200 && isDaysFromNow(renewed.json?.data?.expiresAt, SESSION_DAYS), `device: POST /api/device-session/renew answers 200 with an expiry ${SESSION_DAYS} days from now (status ${renewed.status})`);
      const pats = await call('GET', '/api/pat', { token: access });
      const mine = (pats.json?.data?.items ?? pats.json?.data ?? []).find?.((p) => p.name === 'Deploy check' || token.accessToken.startsWith(p.tokenPrefix ?? '\u0000'));
      if (mine?.id) {
        const revoked = await call('DELETE', `/api/pat/${mine.id}`, { token: access });
        console.log(`note the device check's token was revoked (DELETE /api/pat/:id answered ${revoked.status})`);
      } else console.log('note revoke the "Deploy check" access token from Settings -> Access tokens');
    }
  }
}

// 5. The test sign-in is not part of a production deployment.
const testLogin = await call('POST', '/api/auth/test/login', { body: { email: 'player-a@example.test' } });
check(testLogin.status === 404, `production: the test sign-in route does not exist (got ${testLogin.status})`);

// 6. Failure path.
const anonymous = await call('GET', '/api/system-settings');
check(anonymous.status === 401, `failure: GET /api/system-settings without a token is refused (got ${anonymous.status})`);
const forged = await call('POST', '/api/auth/refresh', { cookie: 'refresh_token=not-a-real-token' });
check(forged.status === 401, `failure: a made-up refresh token is refused (got ${forged.status})`);

console.log(`evidence ${JSON.stringify(evidence)}`);
console.log(failures.length === 0 ? '\nverify-sessions: all checks passed' : `\nverify-sessions: ${failures.length} failure(s)`);
process.exit(failures.length === 0 ? 0 : 1);
