// The Android app's backup sync transport (#14, docs/accounts.md, "Android"):
// the sync routes run natively through the bridge, with the device sign-in
// the native side holds. The WebView never sees a token and never reaches the
// network (its CSP stays `connect-src 'self'`).
import {
  SYNC_CLIENT_SCHEMA_VERSION,
  SyncTransportError,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type SyncErrorKind,
  type SyncTransport,
} from '@ludexa/cloud-sync';

import type { BridgeReply, NativeBridge } from '../native/bridge';
import { nativeSessionState } from '../native/session';

const KINDS: readonly SyncErrorKind[] = ['unauthorized', 'deferred', 'offline', 'server', 'invalid'];

function resultOf<T>(reply: BridgeReply): T {
  if (reply.type === 'sync' && reply.ok === true && typeof reply.data === 'object' && reply.data !== null) return reply.data as T;
  if (reply.type === 'sync' && reply.ok === false) {
    const kind = KINDS.includes(reply.kind as SyncErrorKind) ? (reply.kind as SyncErrorKind) : 'invalid';
    throw new SyncTransportError(kind, `native sync failed (${kind})`, {
      status: typeof reply.status === 'number' ? reply.status : undefined,
      code: typeof reply.code === 'string' ? reply.code : undefined,
    });
  }
  throw new SyncTransportError('invalid', 'the native sync answer could not be read');
}

/**
 * The `SyncTransport` over the native bridge. Before each call it checks that
 * the native session is this device account's (a session of another account
 * is `unauthorized`); a bridge that does not answer is `offline`.
 */
export function createNativeTransport(bridge: NativeBridge, accountId: string): SyncTransport {
  async function call<T>(message: Record<string, unknown> & { type: string }): Promise<T> {
    let reply: BridgeReply;
    try {
      const session = await nativeSessionState(bridge);
      if (session.state !== 'signed-in') throw new SyncTransportError('unauthorized', `the device session is ${session.state}`);
      if (session.account.accountId !== accountId) throw new SyncTransportError('unauthorized', 'the session belongs to another account');
      reply = await bridge.request(message);
    } catch (error) {
      if (error instanceof SyncTransportError) throw error;
      throw new SyncTransportError('offline', 'the native bridge did not answer', { cause: error });
    }
    return resultOf<T>(reply);
  }
  return {
    push(body: PushRequest) {
      return call<PushResponse>({ type: 'sync.push', body: { ...body, clientSchemaVersion: body.clientSchemaVersion || SYNC_CLIENT_SCHEMA_VERSION } });
    },
    pull(since: number, limit: number) {
      return call<PullResponse>({ type: 'sync.pull', since, limit, clientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION });
    },
  };
}
