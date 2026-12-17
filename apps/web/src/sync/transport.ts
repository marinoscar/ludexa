// The web app's backup sync transport (docs/accounts.md): the sync routes
// through the app's one HTTP client, with the session kept by the HttpOnly
// refresh cookie and the access token held in memory only.
import {
  kindOfStatus,
  SYNC_CLIENT_SCHEMA_VERSION,
  SyncTransportError,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type SyncErrorKind,
  type SyncTransport,
} from '@ludexa/cloud-sync';

/** What the transport needs of `PlatformHttpClient` (the app's `api`). */
export interface SessionHttpClient {
  getAccessToken(): string | null;
  setAccessToken(token: string | null): void;
  get<T>(endpoint: string): Promise<T>;
  post<T>(endpoint: string, body?: unknown): Promise<T>;
}

export interface SessionTransportOptions {
  readonly api: SessionHttpClient;
  /** The API's base URL (`/api`). */
  readonly baseUrl: string;
  /** The Web Lock every page of the app takes around a refresh (the same one `api` takes). */
  readonly refreshLockName: string;
  /** The account the sync client syncs for: a session of another account is refused. */
  readonly accountId: string;
}

/** The outcome of one refresh: a new access token is held (`ok`), or why not. */
export type RefreshOutcome = 'ok' | SyncErrorKind;

/** The `sub` claim of an access token (read, not verified: the server verifies every request). */
export function accountIdOfToken(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}

/**
 * One refresh from the HttpOnly cookie, under the app's refresh Web Lock (so
 * this page and every other one never present a rotated cookie twice).
 * Unlike `PlatformHttpClient.refreshToken()` it tells an expired or revoked
 * session (`unauthorized`) from a server it cannot reach (`offline`), so
 * backup can say "Sign in again" only when that is true.
 */
export async function refreshSession(options: Pick<SessionTransportOptions, 'api' | 'baseUrl' | 'refreshLockName'>): Promise<RefreshOutcome> {
  const { api, baseUrl, refreshLockName } = options;
  const run = async (): Promise<RefreshOutcome> => {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/auth/refresh`, { method: 'POST', credentials: 'include' });
    } catch {
      return 'offline';
    }
    if (!response.ok) {
      const kind = kindOfStatus(response.status);
      if (kind === 'unauthorized') api.setAccessToken(null);
      return kind;
    }
    const body = (await response.json().catch(() => null)) as { data?: { accessToken?: unknown }; accessToken?: unknown } | null;
    const token = body?.data?.accessToken ?? body?.accessToken;
    if (typeof token !== 'string' || token.length === 0) return 'invalid';
    api.setAccessToken(token);
    return 'ok';
  };
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== 'function') return run();
  return locks.request(refreshLockName, { mode: 'exclusive' }, run);
}

/** An `ApiError` (or anything with a numeric `status`) becomes its kind; anything else did not reach the server. */
function toSyncError(error: unknown): SyncTransportError {
  if (error instanceof SyncTransportError) return error;
  const status = typeof error === 'object' && error !== null ? (error as { status?: unknown }).status : undefined;
  if (typeof status === 'number') {
    const details = (error as { details?: { code?: unknown } }).details;
    const code = typeof details?.code === 'string' ? details.code : undefined;
    return new SyncTransportError(kindOfStatus(status), `sync request failed with ${status}`, { status, code });
  }
  return new SyncTransportError('offline', 'the sync request did not reach the server', { cause: error });
}

/**
 * The `SyncTransport` over the app's HTTP client. Before a request it makes
 * sure an access token is held (one refresh from the cookie when none is);
 * the client itself refreshes once on a 401 and retries. A session of another
 * account is `unauthorized`: this device's backup belongs to `accountId`.
 */
export function createSessionTransport(options: SessionTransportOptions): SyncTransport {
  const { api, accountId } = options;

  async function ensureSession(): Promise<void> {
    if (api.getAccessToken() === null) {
      const outcome = await refreshSession(options);
      if (outcome !== 'ok') throw new SyncTransportError(outcome, `the session could not be refreshed (${outcome})`);
    }
    const token = api.getAccessToken();
    if (token === null || accountIdOfToken(token) !== accountId) {
      throw new SyncTransportError('unauthorized', 'the session belongs to another account');
    }
  }

  async function call<T>(request: () => Promise<T>): Promise<T> {
    await ensureSession();
    try {
      const data = await request();
      if (data === null || typeof data !== 'object') throw new SyncTransportError('invalid', 'the sync response could not be read');
      return data;
    } catch (error) {
      throw toSyncError(error);
    }
  }

  return {
    push(body: PushRequest) {
      return call(() => api.post<PushResponse>('/sync/push', { ...body, clientSchemaVersion: body.clientSchemaVersion ?? SYNC_CLIENT_SCHEMA_VERSION }));
    },
    pull(since: number, limit: number) {
      const query = new URLSearchParams({ since: String(since), limit: String(limit), clientSchemaVersion: String(SYNC_CLIENT_SCHEMA_VERSION) });
      return call(() => api.get<PullResponse>(`/sync/pull?${query.toString()}`));
    },
  };
}
