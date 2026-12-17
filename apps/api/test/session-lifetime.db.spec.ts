// The sign-in lifetime on a real PostgreSQL, through HTTP, with a fake clock
// (#13, docs/accounts.md): a session that is used survives any number of
// 180-day spans; one left unused for 180 days ends; every refresh rotates the
// token and renews its lifetime; a revoked or replayed token is refused; the
// access token stays 15 minutes long. Only `Date` is faked: the database
// driver's timers run on the real clock.
import { createHash } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const START = new Date('2027-01-04T09:00:00.000Z');

let app: NestFastifyApplication;
let prisma: PrismaService;
let now = START.getTime();
const run = `${Date.now()}`;

function setClock(ms: number): void {
  now = ms;
  jest.setSystemTime(new Date(ms));
}
const advance = (ms: number) => setClock(now + ms);

function refreshCookie(headers: Record<string, unknown>): { value: string; maxAge: number | undefined } | undefined {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw.map(String) : raw === undefined ? [] : [String(raw)];
  const cookie = list.find((entry) => entry.startsWith('refresh_token='));
  if (!cookie) return undefined;
  const value = cookie.slice('refresh_token='.length).split(';', 1)[0] ?? '';
  const maxAge = /Max-Age=(\d+)/i.exec(cookie)?.[1];
  return { value, maxAge: maxAge === undefined ? undefined : Number(maxAge) };
}

interface Session {
  access: string;
  refresh: string;
}

async function signIn(email: string): Promise<Session & { cookieMaxAge?: number }> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email, role: 'viewer' } });
  expect(res.statusCode).toBe(302);
  const access = new URL(String(res.headers.location)).searchParams.get('token');
  const cookie = refreshCookie(res.headers);
  if (!access || !cookie?.value) throw new Error('the test login set no session');
  return { access, refresh: cookie.value, cookieMaxAge: cookie.maxAge };
}

async function refresh(token: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { refresh_token: token } });
  const cookie = refreshCookie(res.headers);
  const data = res.statusCode === 200 ? res.json<{ data: { accessToken: string; expiresIn: number } }>().data : undefined;
  return { status: res.statusCode, data, cookie };
}

async function me(access: string): Promise<number> {
  return (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${access}` } })).statusCode;
}

async function storedExpiry(token: string): Promise<Date> {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: createHash('sha256').update(token).digest('hex') } });
  if (!row) throw new Error('no stored refresh token');
  return row.expiresAt;
}

beforeAll(async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
  });
  setClock(START.getTime());
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app?.close();
  jest.useRealTimers();
});

beforeEach(() => setClock(START.getTime()));

describe('a signed-in session lasts 180 days, renewed on every use', () => {
  it('sets a 180-day refresh cookie at sign-in, stored for 180 days', async () => {
    const session = await signIn(`lifetime-cookie-${run}@example.test`);
    expect(session.cookieMaxAge).toBe(180 * 24 * 60 * 60);
    expect((await storedExpiry(session.refresh)).getTime()).toBe(START.getTime() + 180 * DAY_MS);
  });

  it('survives two years of simulated time when the app is opened online every few months', async () => {
    let session: Session = await signIn(`lifetime-used-${run}@example.test`);
    // Gaps up to just under 180 days, 730 days in all.
    const gaps = [30, 179, 1, 120, 179, 60, 161].map((days) => days * DAY_MS);
    expect(gaps.reduce((a, b) => a + b, 0)).toBe(730 * DAY_MS);
    for (const gap of gaps) {
      advance(gap);
      const result = await refresh(session.refresh);
      expect(result.status).toBe(200);
      expect(result.cookie?.value).toBeTruthy();
      // Rotated: a new token, a new 180-day lifetime from now, a 180-day cookie.
      expect(result.cookie!.value).not.toBe(session.refresh);
      expect(result.cookie!.maxAge).toBe(180 * 24 * 60 * 60);
      expect((await storedExpiry(result.cookie!.value)).getTime()).toBe(now + 180 * DAY_MS);
      session = { access: result.data!.accessToken, refresh: result.cookie!.value };
      expect(await me(session.access)).toBe(200);
    }
  });

  it('is still valid just before 180 unused days', async () => {
    const session = await signIn(`lifetime-edge-${run}@example.test`);
    advance(180 * DAY_MS - MINUTE_MS);
    expect((await refresh(session.refresh)).status).toBe(200);
  });

  it('ends after 180 days unused', async () => {
    const session = await signIn(`lifetime-unused-${run}@example.test`);
    advance(180 * DAY_MS + MINUTE_MS);
    const result = await refresh(session.refresh);
    expect(result.status).toBe(401);
    expect(result.cookie?.value || undefined).toBeUndefined();
  });

  it('ends 180 days after the LAST use, not the first', async () => {
    const session = await signIn(`lifetime-last-use-${run}@example.test`);
    advance(100 * DAY_MS);
    const used = await refresh(session.refresh);
    expect(used.status).toBe(200);
    advance(181 * DAY_MS);
    expect((await refresh(used.cookie!.value)).status).toBe(401);
  });
});

describe('rotation, revocation and the short access token', () => {
  it('keeps the access token 15 minutes long', async () => {
    const session = await signIn(`lifetime-access-${run}@example.test`);
    const result = await refresh(session.refresh);
    expect(result.data?.expiresIn).toBe(15 * 60);
    expect(await me(result.data!.accessToken)).toBe(200);
    advance(16 * MINUTE_MS);
    expect(await me(result.data!.accessToken)).toBe(401);
    // The refresh token still works: the page just takes a new access token.
    expect((await refresh(result.cookie!.value)).status).toBe(200);
  });

  it('refuses a rotated token presented again, and ends the whole session (reuse detection)', async () => {
    const session = await signIn(`lifetime-reuse-${run}@example.test`);
    const first = await refresh(session.refresh);
    expect(first.status).toBe(200);
    expect((await refresh(session.refresh)).status).toBe(401);
    expect((await refresh(first.cookie!.value)).status).toBe(401);
  });

  it('refuses the token after sign-out (revoked)', async () => {
    const session = await signIn(`lifetime-revoked-${run}@example.test`);
    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${session.access}` },
      cookies: { refresh_token: session.refresh },
    });
    expect(logout.statusCode).toBeLessThan(300);
    // The cookie is cleared, not given a 180-day lifetime.
    const cleared = refreshCookie(logout.headers);
    expect(cleared?.value ?? '').toBe('');
    expect((await refresh(session.refresh)).status).toBe(401);
  });

  it('refuses a refresh with no cookie', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/auth/refresh' })).statusCode).toBe(401);
  });
});
