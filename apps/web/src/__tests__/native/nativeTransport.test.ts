// The Android transport and bridge (#14): sync runs natively, the page never
// fetches, an ended session is `unauthorized`, a dead network is `offline`, a
// session of another account never syncs, and a bridge that does not answer
// is treated as an unreachable server.
import { isSyncTransportError, type SyncTransportError } from '@ludexa/cloud-sync';

import { createNativeBridge, getNativeBridge, NativeBridgeTimeout } from '../../native/bridge';
import { parseSessionReply } from '../../native/session';
import { createNativeTransport } from '../../sync/nativeTransport';
import { installFakeNative, PLAYER_A, type FakeNative } from './fakeNative';

const pushBody = { clientSchemaVersion: 1, deviceId: 'device-1', ops: [] };
let fake: FakeNative;
const fetchSpy = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  fake?.uninstall();
  vi.unstubAllGlobals();
  fetchSpy.mockReset();
});

async function failure(promise: Promise<unknown>): Promise<SyncTransportError> {
  try {
    await promise;
  } catch (error) {
    if (isSyncTransportError(error)) return error;
    throw error;
  }
  throw new Error('expected a failure');
}

describe('the bridge', () => {
  it('is absent on the web', () => {
    expect(getNativeBridge()).toBeNull();
  });

  it('matches answers to requests by id and ignores strangers', async () => {
    let listener: ((event: { data: unknown }) => void) | null = null;
    const sent: string[] = [];
    const port = {
      onmessage: null,
      addEventListener: (_: 'message', l: (event: { data: unknown }) => void) => {
        listener = l;
      },
      postMessage: (text: string) => sent.push(text),
    };
    const bridge = createNativeBridge(port);
    const first = bridge.request({ type: 'session.state' });
    const second = bridge.request({ type: 'session.state' });
    const [a, b] = sent.map((text) => JSON.parse(text) as { id: string });
    listener!({ data: 'not json' });
    listener!({ data: JSON.stringify({ type: 'session', id: 'unknown' }) });
    listener!({ data: JSON.stringify({ type: 'session', id: b!.id, state: 'two' }) });
    listener!({ data: JSON.stringify({ type: 'session', id: a!.id, state: 'one' }) });
    await expect(first).resolves.toMatchObject({ state: 'one' });
    await expect(second).resolves.toMatchObject({ state: 'two' });
  });

  it('times out when the native side does not answer', async () => {
    const bridge = createNativeBridge({ onmessage: null, postMessage: () => undefined });
    await expect(bridge.request({ type: 'session.state' }, 10)).rejects.toBeInstanceOf(NativeBridgeTimeout);
  });

  it('reads session replies, and never expects a token', () => {
    expect(parseSessionReply({ type: 'session', available: false, state: 'signed-out' })).toEqual({ state: 'unavailable' });
    expect(parseSessionReply({ type: 'session', available: true, state: 'expired', account: PLAYER_A })).toEqual({ state: 'expired', account: PLAYER_A });
    expect(() => parseSessionReply({ type: 'error', code: 'sign_in_unreachable' })).toThrow(/sign_in_unreachable/);
    expect(() => parseSessionReply({ type: 'session', state: 'signed-in' })).toThrow();
  });
});

describe('createNativeTransport', () => {
  it('pushes and pulls through the bridge and never fetches', async () => {
    fake = installFakeNative({ state: 'signed-in', account: PLAYER_A });
    const transport = createNativeTransport(getNativeBridge()!, PLAYER_A.accountId);
    await expect(transport.push(pushBody)).resolves.toEqual({ acked: [], rejected: [], serverRevision: 1 });
    await expect(transport.pull(0, 50)).resolves.toMatchObject({ hasMore: false });
    expect(fake.messages.map((m) => m.type)).toEqual(['session.state', 'sync.push', 'session.state', 'sync.pull']);
    expect(fake.messages[3]).toMatchObject({ since: 0, limit: 50, clientSchemaVersion: 1 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', { state: 'expired', account: PLAYER_A }],
    ['signed out', { state: 'signed-out' }],
    ['unavailable', { state: 'unavailable' }],
  ] as const)('is unauthorized when the session is %s, without a sync request', async (_, session) => {
    fake = installFakeNative(session);
    const error = await failure(createNativeTransport(getNativeBridge()!, PLAYER_A.accountId).push(pushBody));
    expect(error.kind).toBe('unauthorized');
    expect(fake.messages.some((m) => String(m.type).startsWith('sync.'))).toBe(false);
  });

  it('never syncs a session of another account', async () => {
    fake = installFakeNative({ state: 'signed-in', account: { accountId: 'account-b', displayName: 'Player B' } });
    expect((await failure(createNativeTransport(getNativeBridge()!, PLAYER_A.accountId).pull(0, 10))).kind).toBe('unauthorized');
  });

  it.each([
    ['dns-failure', 'offline'],
    ['server-down', 'server'],
  ] as const)('maps %s to %s', async (network, kind) => {
    fake = installFakeNative({ state: 'signed-in', account: PLAYER_A });
    fake.network = network;
    expect((await failure(createNativeTransport(getNativeBridge()!, PLAYER_A.accountId).push(pushBody))).kind).toBe(kind);
  });

  it('treats a silent bridge as offline', async () => {
    vi.useFakeTimers();
    try {
      fake = installFakeNative({ state: 'signed-in', account: PLAYER_A });
      fake.silent = true;
      const pending = failure(createNativeTransport(getNativeBridge()!, PLAYER_A.accountId).push(pushBody));
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await pending).kind).toBe('offline');
    } finally {
      vi.useRealTimers();
    }
  });
});
