/**
 * Why a transport call failed. The client maps each kind to a status and
 * never lets one reach a caller:
 *
 * | kind | when | client |
 * |---|---|---|
 * | `unauthorized` | 401 / 403 | pauses (`paused-unauthorized`, "Sign in again" in Settings) |
 * | `deferred` | 409 `client_newer` / 426 `client_too_old` | pauses (`deferred`), outbox kept |
 * | `offline` | no network, DNS, CORS, timeout, aborted | backs off (`offline`) |
 * | `server` | 5xx, 429 | backs off (`error`) |
 * | `invalid` | another 4xx, an unreadable body | backs off (`error`) |
 */
export type SyncErrorKind = 'unauthorized' | 'deferred' | 'offline' | 'server' | 'invalid';

export class SyncTransportError extends Error {
  readonly kind: SyncErrorKind;
  readonly status?: number;
  /** `client_newer` or `client_too_old` for `deferred`. */
  readonly code?: string;

  constructor(kind: SyncErrorKind, message: string, options: { status?: number; code?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'SyncTransportError';
    this.kind = kind;
    this.status = options.status;
    this.code = options.code;
  }
}

export function isSyncTransportError(error: unknown): error is SyncTransportError {
  return error instanceof SyncTransportError;
}

/** The error kind of an HTTP status that is not a success. */
export function kindOfStatus(status: number): SyncErrorKind {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 409 || status === 426) return 'deferred';
  if (status === 429 || status >= 500) return 'server';
  return 'invalid';
}
