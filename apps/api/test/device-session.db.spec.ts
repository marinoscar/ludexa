// The Android app's 365-day device sign-in on a real PostgreSQL, through HTTP,
// with a fake clock (#14, docs/accounts.md, "Android"): the device flow issues
// a 365-day personal access token; renewing it when online keeps it alive
// indefinitely; unused for 365 days it ends; revoking the device session or
// the token ends it at once and it cannot be renewed; a hand-made PAT or a
// browser session is never renewed. Only `Date` is faked.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createApp } from '../src/main';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const START = new Date('2027-02-01T09:00:00.000Z');

let app: NestFastifyApplication;
let now = START.getTime();
const run = `${Date.now()}`;

function setClock(ms: number): void {
  now = ms;
  jest.setSystemTime(new Date(ms));
}
const advance = (ms: number) => setClock(now + ms);

async function browserSession(email: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email, role: 'viewer' } });
  expect(res.statusCode).toBe(302);
  const access = new URL(String(res.headers.location)).searchParams.get('token');
  if (!access) throw new Error('the test login set no session');
  return access;
}

interface DeviceToken {
  accessToken: string;
  credentialType?: string;
  expiresAt?: string;
  tokenId?: string;
}

/** The Android app's sign-in: a device code, approved in the browser by `access`, collected as a PAT. */
async function deviceSignIn(access: string): Promise<DeviceToken> {
  const code = await app.inject({
    method: 'POST',
    url: '/api/auth/device/code',
    payload: { clientInfo: { tokenType: 'pat', deviceName: 'Ludexa on Android', platform: 'android' } },
  });
  expect(code.statusCode).toBe(200);
  const { deviceCode, userCode } = code.json<{ data: { deviceCode: string; userCode: string } }>().data;
  const pending = await app.inject({ method: 'POST', url: '/api/auth/device/token', payload: { deviceCode } });
  expect(pending.statusCode).toBe(400);
  expect(pending.json<{ error: string }>().error).toBe('authorization_pending');
  const approve = await app.inject({
    method: 'POST',
    url: '/api/auth/device/authorize',
    headers: { authorization: `Bearer ${access}` },
    payload: { userCode, approve: true },
  });
  expect(approve.statusCode).toBe(200);
  advance(10_000); // past the poll interval
  const token = await app.inject({ method: 'POST', url: '/api/auth/device/token', payload: { deviceCode } });
  expect(token.statusCode).toBe(200);
  return token.json<{ data: DeviceToken }>().data;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function renew(token: string) {
  const res = await app.inject({ method: 'POST', url: '/api/device-session/renew', headers: bearer(token) });
  return { status: res.statusCode, body: res.json<{ data?: { accountId: string; displayName: string | null; expiresAt: string }; code?: string }>() };
}

async function sync(token: string): Promise<number> {
  return (await app.inject({ method: 'GET', url: '/api/sync/pull?since=0&limit=10&clientSchemaVersion=1', headers: bearer(token) })).statusCode;
}

beforeAll(async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
  });
  setClock(START.getTime());
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  jest.useRealTimers();
});

beforeEach(() => setClock(START.getTime()));

describe('the device flow issues a 365-day personal access token', () => {
  it('collects a PAT that expires 365 days after collection and authenticates sync', async () => {
    const token = await deviceSignIn(await browserSession(`device-issue-${run}@example.test`));
    expect(token.credentialType).toBe('pat');
    expect(token.accessToken.startsWith('pat_')).toBe(true);
    expect(new Date(token.expiresAt!).getTime()).toBe(now + 365 * DAY_MS);
    expect(await sync(token.accessToken)).toBe(200);
  });

  it('ends after 365 days unused', async () => {
    const token = await deviceSignIn(await browserSession(`device-unused-${run}@example.test`));
    advance(365 * DAY_MS + MINUTE_MS);
    expect(await sync(token.accessToken)).toBe(401);
    expect((await renew(token.accessToken)).status).toBe(401);
  });
});

describe('renewing keeps a used device signed in', () => {
  it('survives two years when the app is opened online every few months', async () => {
    const email = `device-used-${run}@example.test`;
    const token = await deviceSignIn(await browserSession(email));
    const gaps = [30, 179, 1, 120, 179, 60, 161].map((days) => days * DAY_MS);
    for (const gap of gaps) {
      advance(gap);
      const result = await renew(token.accessToken);
      expect(result.status).toBe(200);
      expect(new Date(result.body.data!.expiresAt).getTime()).toBe(now + 365 * DAY_MS);
      expect(result.body.data!.displayName).toBeTruthy();
      expect(await sync(token.accessToken)).toBe(200);
    }
  });

  it('ends 365 days after the last renewal', async () => {
    const token = await deviceSignIn(await browserSession(`device-last-${run}@example.test`));
    advance(100 * DAY_MS);
    expect((await renew(token.accessToken)).status).toBe(200);
    advance(365 * DAY_MS - MINUTE_MS);
    expect(await sync(token.accessToken)).toBe(200);
    advance(2 * MINUTE_MS);
    expect(await sync(token.accessToken)).toBe(401);
  });

  it('answers the account it belongs to and never a token', async () => {
    const token = await deviceSignIn(await browserSession(`device-info-${run}@example.test`));
    const result = await renew(token.accessToken);
    expect(Object.keys(result.body.data!).sort()).toEqual(['accountId', 'displayName', 'expiresAt']);
    expect(JSON.stringify(result.body)).not.toContain('pat_');
  });
});

describe('revocation and what is never renewed', () => {
  it('a revoked device session ends the token at once and it cannot be renewed', async () => {
    const access = await browserSession(`device-revoked-${run}@example.test`);
    const token = await deviceSignIn(access);
    const sessions = await app.inject({ method: 'GET', url: '/api/auth/device/sessions', headers: bearer(access) });
    const id = sessions.json<{ data: { sessions: { id: string }[] } }>().data.sessions[0]!.id;
    expect((await app.inject({ method: 'DELETE', url: `/api/auth/device/sessions/${id}`, headers: bearer(access) })).statusCode).toBe(200);
    expect(await sync(token.accessToken)).toBe(401);
    expect((await renew(token.accessToken)).status).toBe(401);
  });

  it('a token the device revoked itself (sign out) ends at once', async () => {
    const token = await deviceSignIn(await browserSession(`device-signout-${run}@example.test`));
    const res = await app.inject({ method: 'DELETE', url: `/api/pat/${token.tokenId}`, headers: bearer(token.accessToken) });
    expect(res.statusCode).toBe(204);
    expect(await sync(token.accessToken)).toBe(401);
  });

  it('never renews a hand-made PAT or a browser session', async () => {
    const access = await browserSession(`device-handmade-${run}@example.test`);
    expect((await renew(access)).status).toBe(403);
    const made = await app.inject({
      method: 'POST',
      url: '/api/pat',
      headers: bearer(access),
      payload: { name: 'A script', durationValue: 7, durationUnit: 'days' },
    });
    expect(made.statusCode).toBe(201);
    const raw = made.json<{ data: { token: string } }>().data.token;
    expect((await renew(raw)).status).toBe(403);
  });
});
