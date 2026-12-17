import { kindOfStatus, SyncTransportError } from './errors.js';
import { SYNC_CLIENT_SCHEMA_VERSION, type PullResponse, type PushRequest, type PushResponse, type SyncTransport } from './protocol.js';

export interface FetchTransportOptions {
  /** The API's base URL, for example `/api` (same origin) or `https://example.test/api`. */
  readonly baseUrl: string;
  /**
   * The current access token (held in memory by the app's sign-in, #13), sent
   * as `Authorization: Bearer`. `undefined` sends none: the refresh cookie
   * (`credentials: 'include'`) is the only credential then.
   */
  readonly getAccessToken?: () => string | undefined | Promise<string | undefined>;
  /** Default: the global `fetch`. */
  readonly fetch?: typeof fetch;
  /** Abort a request after this many milliseconds (an `offline` error). Default 30 s. */
  readonly timeoutMs?: number;
  /** Default {@link SYNC_CLIENT_SCHEMA_VERSION}. */
  readonly clientSchemaVersion?: number;
}

/**
 * The web transport: `fetch` to `POST {baseUrl}/sync/push` and
 * `GET {baseUrl}/sync/pull`, unwrapping the API's `{ data }` envelope. Every
 * failure is a {@link SyncTransportError}; it never throws anything else.
 */
export function createFetchTransport(options: FetchTransportOptions): SyncTransport {
  const base = options.baseUrl.replace(/\/+$/, '');
  const version = options.clientSchemaVersion ?? SYNC_CLIENT_SCHEMA_VERSION;
  const timeoutMs = options.timeoutMs ?? 30_000;

  async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const doFetch = options.fetch ?? globalThis.fetch;
    if (typeof doFetch !== 'function') throw new SyncTransportError('offline', 'fetch is not available');
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    let token: string | undefined;
    try {
      token = await options.getAccessToken?.();
    } catch (error) {
      throw new SyncTransportError('unauthorized', 'no access token', { cause: error });
    }
    if (token) headers.authorization = `Bearer ${token}`;
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers,
        credentials: 'include',
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller?.signal,
      });
    } catch (error) {
      throw new SyncTransportError('offline', 'the sync request did not reach the server', { cause: error });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      json = undefined;
    }
    if (!response.ok) {
      const details = (json as { details?: { code?: unknown } } | undefined)?.details;
      const code = typeof details?.code === 'string' ? details.code : undefined;
      throw new SyncTransportError(kindOfStatus(response.status), `sync request failed with ${response.status}`, { status: response.status, code });
    }
    const data = (json as { data?: unknown } | undefined)?.data;
    if (data === undefined || data === null || typeof data !== 'object') {
      throw new SyncTransportError('invalid', 'the sync response could not be read', { status: response.status });
    }
    return data as T;
  }

  return {
    push(body: PushRequest) {
      return request<PushResponse>('POST', '/sync/push', { ...body, clientSchemaVersion: body.clientSchemaVersion ?? version });
    },
    pull(since: number, limit: number) {
      const query = new URLSearchParams({ since: String(since), limit: String(limit), clientSchemaVersion: String(version) });
      return request<PullResponse>('GET', `/sync/pull?${query.toString()}`);
    },
  };
}
