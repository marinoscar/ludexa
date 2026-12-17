/**
 * The wire protocol of backup sync (docs/sync.md), shared by the client, the
 * fetch transport and the fake server. The API's own copy is
 * `apps/api/src/sync/sync.schemas.ts`; `test/fixtures/merge-scenarios.json`
 * pins the expectations both must meet.
 */
import type { OutboxEntity } from '@ludexa/local-storage';

/** The sync protocol version this client speaks (`clientSchemaVersion`). */
export const SYNC_CLIENT_SCHEMA_VERSION = 1;

/** The payload shape version this client reads and writes (the local store's `OUTBOX_PAYLOAD_VERSION`). */
export const SYNC_PAYLOAD_VERSION = 1;

/** Server limits the client respects. */
export const SYNC_MAX_OPS_PER_PUSH = 200;
export const SYNC_MAX_PULL_LIMIT = 500;

export interface PushOp {
  readonly opId: string;
  readonly profileKey: string;
  readonly entity: OutboxEntity;
  readonly entityId: string;
  readonly payloadVersion: number;
  readonly payload: unknown;
}

/** `POST /api/sync/push`. */
export interface PushRequest {
  readonly clientSchemaVersion: number;
  readonly deviceId: string;
  readonly ops: readonly PushOp[];
}

export type RejectCode = 'invalid_op' | 'unsupported_payload_version' | 'payload_too_large' | 'invalid_payload';

export interface PushResponse {
  /** Applied now or before (idempotent by `opId`): drop them from the outbox. */
  readonly acked: string[];
  /** Refused for good: drop them too. */
  readonly rejected: Array<{ readonly opId: string; readonly code: RejectCode }>;
  readonly serverRevision: number;
}

/** One changed record of `GET /api/sync/pull`. */
export interface PullRecord {
  readonly revision: number;
  readonly entity: OutboxEntity;
  readonly profileKey: string;
  readonly entityId: string;
  readonly payloadVersion: number;
  readonly payload: unknown;
}

export interface PullResponse {
  readonly records: PullRecord[];
  readonly nextSince: number;
  readonly hasMore: boolean;
  /** The account's latest revision; a `since` above it means the server's data was reset or restored. */
  readonly serverRevision: number;
}

/** What carries requests to the server: `createFetchTransport` on the web, a native bridge on Android (#14). */
export interface SyncTransport {
  push(body: PushRequest): Promise<PushResponse>;
  pull(since: number, limit: number): Promise<PullResponse>;
}
