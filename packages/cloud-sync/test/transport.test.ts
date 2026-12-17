import { describe, expect, it, vi } from 'vitest';

import { backoffCeilingMs, backoffDelayMs, createFetchTransport, isSyncTransportError, type SyncTransportError } from '../src/index.js';

function respond(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}

async function failure(promise: Promise<unknown>): Promise<SyncTransportError> {
  try {
    await promise;
  } catch (error) {
    if (isSyncTransportError(error)) return error;
    throw error;
  }
  throw new Error('expected a failure');
}

describe('createFetchTransport', () => {
  it('pushes with the bearer token and the refresh cookie, and unwraps the envelope', async () => {
    const fetch = respond(200, { data: { acked: ['a'], rejected: [], serverRevision: 3 }, meta: {} });
    const transport = createFetchTransport({ baseUrl: 'https://example.test/api/', getAccessToken: () => 'token-1', fetch });
    const res = await transport.push({ clientSchemaVersion: 1, deviceId: 'd', ops: [] });
    expect(res).toEqual({ acked: ['a'], rejected: [], serverRevision: 3 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://example.test/api/sync/push');
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer token-1');
    expect(JSON.parse(String(init?.body))).toEqual({ clientSchemaVersion: 1, deviceId: 'd', ops: [] });
  });

  it('pulls with since, limit and the protocol version, without a token when there is none', async () => {
    const fetch = respond(200, { data: { records: [], nextSince: 4, hasMore: false, serverRevision: 4 } });
    const transport = createFetchTransport({ baseUrl: '/api', fetch });
    expect(await transport.pull(4, 50)).toMatchObject({ nextSince: 4 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/sync/pull?since=4&limit=50&clientSchemaVersion=1');
    expect((init?.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('maps statuses and network failures to error kinds', async () => {
    const cases: Array<[number, unknown, string, string?]> = [
      [401, { code: 'UNAUTHORIZED' }, 'unauthorized'],
      [403, {}, 'unauthorized'],
      [409, { code: 'SYNC_CLIENT_NEWER', details: { code: 'client_newer' } }, 'deferred', 'client_newer'],
      [426, { code: 'SYNC_CLIENT_TOO_OLD', details: { code: 'client_too_old' } }, 'deferred', 'client_too_old'],
      [500, {}, 'server'],
      [503, undefined, 'server'],
      [429, {}, 'server'],
      [400, {}, 'invalid'],
    ];
    for (const [status, body, kind, code] of cases) {
      const error = await failure(createFetchTransport({ baseUrl: '/api', fetch: respond(status, body) }).pull(0, 1));
      expect({ status: error.status, kind: error.kind, code: error.code }).toEqual({ status, kind, code });
    }
    const offline = await failure(createFetchTransport({ baseUrl: '/api', fetch: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) }).pull(0, 1));
    expect(offline.kind).toBe('offline');
    const unreadable = await failure(createFetchTransport({ baseUrl: '/api', fetch: vi.fn(async () => new Response('<html>', { status: 200 })) }).pull(0, 1));
    expect(unreadable.kind).toBe('invalid');
    const noToken = await failure(createFetchTransport({ baseUrl: '/api', fetch: respond(200, {}), getAccessToken: () => { throw new Error('signed out'); } }).pull(0, 1));
    expect(noToken.kind).toBe('unauthorized');
  });

  it('aborts a request that hangs, as offline', async () => {
    const hanging = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    const error = await failure(createFetchTransport({ baseUrl: '/api', fetch: hanging, timeoutMs: 5 }).pull(0, 1));
    expect(error.kind).toBe('offline');
  });
});

describe('backoff', () => {
  it('doubles from 2 s and caps at 15 min', () => {
    expect([1, 2, 3, 4, 9, 10, 11, 50].map((a) => backoffCeilingMs(a))).toEqual([2_000, 4_000, 8_000, 16_000, 512_000, 900_000, 900_000, 900_000]);
    expect(backoffCeilingMs(3, { baseMs: 100, capMs: 300 })).toBe(300);
  });

  it('uses full jitter within [0, ceiling]', () => {
    expect(backoffDelayMs(4, () => 0)).toBe(0);
    expect(backoffDelayMs(4, () => 0.5)).toBe(8_000);
    expect(backoffDelayMs(4, () => 0.999999)).toBeLessThanOrEqual(16_000);
    expect(backoffDelayMs(40, () => 0.999999)).toBeLessThanOrEqual(900_000);
    for (let i = 0; i < 200; i += 1) {
      const attempt = 1 + (i % 15);
      const d = backoffDelayMs(attempt);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(backoffCeilingMs(attempt));
    }
  });
});
