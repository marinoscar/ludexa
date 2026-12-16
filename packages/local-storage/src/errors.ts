/** The closed list of storage failure codes. A caller shows a message per code. */
export type StorageErrorCode =
  | 'quota_exceeded'
  | 'corrupt_record'
  | 'conflict'
  | 'unavailable'
  | 'not_found'
  | 'invalid_import';

export interface StorageErrorDetails {
  /** The record concerned, when there is one (for example the corrupt session). */
  readonly recordId?: string;
  /** A short, data-free explanation. */
  readonly reason?: string;
  readonly cause?: unknown;
}

/** Every failure the store reports is a `StorageError` with a code. Nothing stored is deleted by a failure. */
export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly recordId?: string;
  readonly reason?: string;

  constructor(code: StorageErrorCode, message: string, details: StorageErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'StorageError';
    this.code = code;
    this.recordId = details.recordId;
    this.reason = details.reason;
  }
}

/** A save with a stale `expectedRevision`. */
export class ConflictError extends StorageError {
  readonly expectedRevision: number;
  readonly currentRevision: number;

  constructor(recordId: string, expectedRevision: number, currentRevision: number) {
    super('conflict', `Session ${recordId} was saved elsewhere (revision ${currentRevision}, expected ${expectedRevision}).`, {
      recordId,
      reason: 'stale_revision',
    });
    this.name = 'ConflictError';
    this.expectedRevision = expectedRevision;
    this.currentRevision = currentRevision;
  }
}

export function isStorageError(error: unknown, code?: StorageErrorCode): error is StorageError {
  return error instanceof StorageError && (code === undefined || error.code === code);
}

const UNAVAILABLE_NAMES = new Set([
  'MissingAPIError',
  'OpenFailedError',
  'DatabaseClosedError',
  'InvalidStateError',
  'VersionError',
  'UnknownError',
  'NotFoundError',
  'SecurityError',
]);

function errorName(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'name' in error && typeof error.name === 'string') return error.name;
  return undefined;
}

function innerError(error: unknown): unknown {
  if (error && typeof error === 'object') {
    if ('inner' in error && error.inner) return error.inner;
    if ('cause' in error && error.cause) return error.cause;
  }
  return undefined;
}

/**
 * Maps a backend error (a DOMException or a Dexie error, possibly wrapped) to
 * a `StorageError`. Errors that are not storage failures (a programming error)
 * are returned unchanged.
 */
export function toStorageError(error: unknown): unknown {
  if (error instanceof StorageError) return error;
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const name = errorName(current);
    if (name === 'QuotaExceededError') {
      return new StorageError('quota_exceeded', 'The device is out of storage space for Ludexa. Nothing already saved was lost.', {
        cause: error,
      });
    }
    if (name === 'ConstraintError') {
      return new StorageError('conflict', 'A record with the same identity already exists.', { cause: error });
    }
    if (name && UNAVAILABLE_NAMES.has(name)) {
      return new StorageError('unavailable', 'Local storage is not available.', { cause: error, reason: name });
    }
    current = innerError(current);
  }
  return error;
}
