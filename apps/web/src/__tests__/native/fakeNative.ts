// A fake of the Android app's `ludexaNative` bridge for the web tests (#14):
// the same typed operations and answers as apps/android BridgePolicy.kt, over
// a simulated native session and a simulated server. No real credential.
import { resetNativeBridge } from '../../native/bridge';

export type FakeNetwork = 'up' | 'dns-failure' | 'server-down';
export type FakeSession =
  | { state: 'unavailable' }
  | { state: 'signed-out' }
  | { state: 'pending'; userCode: string }
  | { state: 'signed-in'; account: { accountId: string; displayName: string | null } }
  | { state: 'expired'; account: { accountId: string; displayName: string | null } };

export interface FakeNative {
  session: FakeSession;
  network: FakeNetwork;
  /** Every message the page sent (parsed). */
  readonly messages: Record<string, unknown>[];
  /** Pages the native side opened in the system browser. */
  readonly opened: string[];
  /** Ops the server received. */
  readonly pushedOps: unknown[];
  /** The player approves the phone in the browser. */
  approve(account?: { accountId: string; displayName: string | null }): void;
  /** Stop answering (a hung bridge). */
  silent: boolean;
  /** The server revoked the token: the next sync call answers 401 and the native session ends. */
  revoked: boolean;
  uninstall(): void;
}

export const PLAYER_A = { accountId: 'account-a', displayName: 'Player A' };

/** The server the fake app was built for (#140: the APK names it on the sign-in screen). */
export const FAKE_SERVER = 'https://ludexa.example.test';

export function installFakeNative(initial: FakeSession = { state: 'signed-out' }): FakeNative {
  const fake: FakeNative = {
    session: initial,
    network: 'up',
    messages: [],
    opened: [],
    pushedOps: [],
    silent: false,
    revoked: false,
    approve(account = PLAYER_A) {
      fake.session = { state: 'signed-in', account };
    },
    uninstall() {
      delete (globalThis as { ludexaNative?: unknown }).ludexaNative;
      resetNativeBridge();
    },
  };

  const sessionReply = () => {
    const s = fake.session;
    if (s.state === 'unavailable') return { type: 'session', available: false, state: 'signed-out' };
    if (s.state === 'pending') return { type: 'session', available: true, state: 'pending', userCode: s.userCode };
    if (s.state === 'signed-in') return { type: 'session', available: true, state: 'signed-in', account: s.account, expiresAt: '2027-07-01T00:00:00.000Z' };
    if (s.state === 'expired') return { type: 'session', available: true, state: 'expired', account: s.account };
    return { type: 'session', available: true, state: 'signed-out', server: FAKE_SERVER };
  };

  const syncReply = (data: unknown) => {
    if (fake.session.state !== 'signed-in') return { type: 'sync', ok: false, kind: 'unauthorized' };
    if (fake.network === 'dns-failure') return { type: 'sync', ok: false, kind: 'offline' };
    if (fake.network === 'server-down') return { type: 'sync', ok: false, kind: 'server', status: 503 };
    if (fake.revoked) {
      fake.session = { state: 'expired', account: fake.session.account };
      return { type: 'sync', ok: false, kind: 'unauthorized', status: 401 };
    }
    return { type: 'sync', ok: true, data };
  };

  const handle = (message: Record<string, unknown>): Record<string, unknown> => {
    switch (message.type) {
      case 'session.state':
        return sessionReply();
      case 'session.signIn':
        if (fake.network !== 'up') return { type: 'error', code: 'sign_in_unreachable' };
        if (fake.session.state !== 'pending') fake.session = { state: 'pending', userCode: 'ABCD-1234' };
        fake.opened.push('https://api.example.test/activate?code=ABCD-1234');
        return sessionReply();
      case 'session.cancelSignIn':
        if (fake.session.state === 'pending') fake.session = { state: 'signed-out' };
        return sessionReply();
      case 'session.signOut':
        fake.session = { state: 'signed-out' };
        return sessionReply();
      case 'sync.push': {
        const body = message.body as { ops: { opId: string }[] };
        const reply = syncReply({ acked: body.ops.map((op) => op.opId), rejected: [], serverRevision: 1 });
        if (reply.ok) fake.pushedOps.push(...body.ops);
        return reply;
      }
      case 'sync.pull':
        return syncReply({ records: [], nextSince: 1, hasMore: false, serverRevision: 1 });
      default:
        return { type: 'error', code: 'unknown_type' };
    }
  };

  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage(text: string) {
      const message = JSON.parse(text) as Record<string, unknown>;
      fake.messages.push(message);
      if (fake.silent) return;
      setTimeout(() => port.onmessage?.({ data: JSON.stringify({ ...handle(message), id: message.id }) }), 0);
    },
  };
  (globalThis as { ludexaNative?: unknown }).ludexaNative = port;
  resetNativeBridge();
  return fake;
}
