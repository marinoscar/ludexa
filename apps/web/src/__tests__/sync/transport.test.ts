// The backup sync transport (docs/accounts.md): an expired or revoked session
// is `unauthorized` ("Sign in again"), a server it cannot reach is `offline`
// (tries again later), and a session of another account never syncs.
import { isSyncTransportError, type SyncTransportError } from '@ludexa/cloud-sync';

import { accountIdOfToken, createSessionTransport, refreshSession, type SessionHttpClient } from '../../sync/transport';

function tokenFor(sub: string): string {
  const payload = btoa(JSON.stringify({ sub, exp: 9_999_999_999 })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `header.${payload}.signature`;
}

function fakeApi(initial: string | null = null): SessionHttpClient & { calls: string[]; next?: () => unknown } {
  let token = initial;
  const api: SessionHttpClient & { calls: string[]; next?: () => unknown } = {
    calls: [],
    getAccessToken: () => token,
    setAccessToken: (next) => {
      token = next;
    },
    async get<T>(endpoint: string) {
      api.calls.push(`GET ${endpoint}`);
      return api.next!() as T;
    },
    async post<T>(endpoint: string) {
      api.calls.push(`POST ${endpoint}`);
      return api.next!() as T;
    },
  };
  return api;
}

const options = { baseUrl: '/api', refreshLockName: 'test-refresh', accountId: 'account-a' };
const pushBody = { clientSchemaVersion: 1, deviceId: 'device-1', ops: [] };

async function failure(promise: Promise<unknown>): Promise<SyncTransportError> {
  try {
    await promise;
  } catch (error) {
    if (isSyncTransportError(error)) return error;
    throw error;
  }
  throw new Error('expected a failure');
}

afterEach(() => vi.unstubAllGlobals());

describe('accountIdOfToken', () => {
  it('reads the sub claim', () => {
    expect(accountIdOfToken(tokenFor('account-a'))).toBe('account-a');
  });
  it.each(['', 'not-a-token', 'a.%%%.c'])('is null for %j', (token) => {
    expect(accountIdOfToken(token)).toBeNull();
  });
});

describe('refreshSession', () => {
  it('holds the new access token in memory', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { accessToken: tokenFor('account-a'), expiresIn: 900 } }))));
    const api = fakeApi();
    expect(await refreshSession({ api, ...options })).toBe('ok');
    expect(api.getAccessToken()).toBe(tokenFor('account-a'));
    expect(fetch).toHaveBeenCalledWith('/api/auth/refresh', { method: 'POST', credentials: 'include' });
  });

  it('tells an expired or revoked session from an unreachable server', async () => {
    const api = fakeApi('old');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    expect(await refreshSession({ api, ...options })).toBe('unauthorized');
    expect(api.getAccessToken()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    expect(await refreshSession({ api, ...options })).toBe('offline');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
    expect(await refreshSession({ api, ...options })).toBe('server');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"data":{}}')));
    expect(await refreshSession({ api, ...options })).toBe('invalid');
  });
});

describe('createSessionTransport', () => {
  it('refreshes once when no access token is held, then pushes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { accessToken: tokenFor('account-a') } }))));
    const api = fakeApi();
    api.next = () => ({ acked: [], rejected: [], serverRevision: 0 });
    const transport = createSessionTransport({ api, ...options });
    await expect(transport.push(pushBody)).resolves.toEqual({ acked: [], rejected: [], serverRevision: 0 });
    expect(api.calls).toEqual(['POST /sync/push']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('is unauthorized (no request) when the session ended', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    const api = fakeApi();
    const error = await failure(createSessionTransport({ api, ...options }).pull(0, 10));
    expect(error.kind).toBe('unauthorized');
    expect(api.calls).toEqual([]);
  });

  it('is offline (no request) when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const error = await failure(createSessionTransport({ api: fakeApi(), ...options }).pull(0, 10));
    expect(error.kind).toBe('offline');
  });

  it('never syncs with a session of another account', async () => {
    const api = fakeApi(tokenFor('account-b'));
    api.next = () => ({ acked: [], rejected: [], serverRevision: 0 });
    const error = await failure(createSessionTransport({ api, ...options }).push(pushBody));
    expect(error.kind).toBe('unauthorized');
    expect(api.calls).toEqual([]);
  });

  it.each([
    [{ status: 401 }, 'unauthorized', undefined],
    [{ status: 409, details: { code: 'client_newer' } }, 'deferred', 'client_newer'],
    [{ status: 426, details: { code: 'client_too_old' } }, 'deferred', 'client_too_old'],
    [{ status: 503 }, 'server', undefined],
    [{ status: 400 }, 'invalid', undefined],
    [new TypeError('Failed to fetch'), 'offline', undefined],
  ])('maps %j to %s', async (thrown, kind, code) => {
    const api = fakeApi(tokenFor('account-a'));
    api.next = () => {
      throw thrown;
    };
    const error = await failure(createSessionTransport({ api, ...options }).pull(3, 10));
    expect(error.kind).toBe(kind);
    expect(error.code).toBe(code);
    expect(api.calls).toEqual(['GET /sync/pull?since=3&limit=10&clientSchemaVersion=1']);
  });
});
