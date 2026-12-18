// The Android sign-in as the web layer sees it (#14, docs/accounts.md,
// "Android"): a state and an account id and name, never a token. The token
// lives natively in EncryptedSharedPreferences; the WebView never holds it.
import type { NativeBridge, BridgeReply } from './bridge';

export interface NativeAccount {
  readonly accountId: string;
  readonly displayName: string | null;
}

export type NativeSessionState =
  | { readonly state: 'unavailable' }
  /** `server`: the origin this app signs in to (#140), when the build names one. */
  | { readonly state: 'signed-out'; readonly server?: string }
  | { readonly state: 'pending'; readonly userCode: string }
  | { readonly state: 'signed-in'; readonly account: NativeAccount; readonly expiresAt: string | null }
  | { readonly state: 'expired'; readonly account: NativeAccount };

/** Why an operation did not reach the native side or the server (sign-in offline). */
export class NativeSessionError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`native session: ${code}`);
    this.name = 'NativeSessionError';
    this.code = code;
  }
}

function accountOf(value: unknown): NativeAccount | null {
  if (typeof value !== 'object' || value === null) return null;
  const { accountId, displayName } = value as Record<string, unknown>;
  if (typeof accountId !== 'string' || accountId.length === 0) return null;
  return { accountId, displayName: typeof displayName === 'string' ? displayName : null };
}

/** Reads a `session` reply; anything unexpected is an error. */
export function parseSessionReply(reply: BridgeReply): NativeSessionState {
  if (reply.type === 'error') throw new NativeSessionError(typeof reply.code === 'string' ? reply.code : 'error');
  if (reply.type !== 'session') throw new NativeSessionError('invalid');
  if (reply.available === false) return { state: 'unavailable' };
  switch (reply.state) {
    case 'signed-out':
      return typeof reply.server === 'string' && reply.server.length > 0 ? { state: 'signed-out', server: reply.server } : { state: 'signed-out' };
    case 'pending':
      return { state: 'pending', userCode: typeof reply.userCode === 'string' ? reply.userCode : '' };
    case 'signed-in': {
      const account = accountOf(reply.account);
      if (!account) throw new NativeSessionError('invalid');
      return { state: 'signed-in', account, expiresAt: typeof reply.expiresAt === 'string' ? reply.expiresAt : null };
    }
    case 'expired': {
      const account = accountOf(reply.account);
      if (!account) throw new NativeSessionError('invalid');
      return { state: 'expired', account };
    }
    default:
      throw new NativeSessionError('invalid');
  }
}

const SHORT_MS = 10_000;

/** The native session's state (no network). */
export async function nativeSessionState(bridge: NativeBridge): Promise<NativeSessionState> {
  return parseSessionReply(await bridge.request({ type: 'session.state' }, SHORT_MS));
}

/** Starts (or re-opens) sign-in: the system browser shows the approval page. */
export async function nativeSignIn(bridge: NativeBridge): Promise<NativeSessionState> {
  return parseSessionReply(await bridge.request({ type: 'session.signIn' }));
}

export async function nativeCancelSignIn(bridge: NativeBridge): Promise<NativeSessionState> {
  return parseSessionReply(await bridge.request({ type: 'session.cancelSignIn' }));
}

/** Signs out (unpairs): the token is revoked and forgotten natively. Local data stays. */
export async function nativeSignOut(bridge: NativeBridge): Promise<NativeSessionState> {
  return parseSessionReply(await bridge.request({ type: 'session.signOut' }));
}
