import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * The sync protocol's version (docs/sync.md). A client sends the version it
 * speaks; the server answers 409 `client_newer` to a newer one and 426
 * `client_too_old` to one older than {@link SYNC_MIN_CLIENT_SCHEMA_VERSION}.
 * Both mean "defer sync": the client keeps playing and keeps its outbox.
 */
export const SYNC_SCHEMA_VERSION = 1;
export const SYNC_MIN_CLIENT_SCHEMA_VERSION = 1;

/** The payload shape version of each entity this server reads (the local store's `OUTBOX_PAYLOAD_VERSION`). */
export const SYNC_PAYLOAD_VERSION = 1;

/** At most this many operations per push. */
export const SYNC_MAX_OPS = 200;
/** At most this many bytes of JSON per operation payload; a larger one is rejected (`payload_too_large`). */
export const SYNC_MAX_PAYLOAD_BYTES = 16 * 1024;
/** Pull page size: default and maximum. */
export const SYNC_PULL_DEFAULT_LIMIT = 200;
export const SYNC_PULL_MAX_LIMIT = 500;

export const SYNC_ENTITIES = ['result', 'achievement', 'setting'] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

/**
 * One operation of a push. The envelope is checked strictly enough to address
 * the operation (`opId`); everything else is checked per operation, so one bad
 * entry is rejected with a code instead of blocking the whole batch forever.
 */
export const pushOpSchema = z.object({
  opId: z.uuid(),
  profileKey: z.string().max(64),
  entity: z.string().max(32),
  entityId: z.string().max(64),
  payloadVersion: z.number().int(),
  payload: z.unknown(),
});
export type PushOp = z.infer<typeof pushOpSchema>;

/** `POST /api/sync/push`. */
export const pushBodySchema = z.object({
  clientSchemaVersion: z.number().int().min(1),
  deviceId: z.string().trim().min(1).max(64),
  ops: z.array(pushOpSchema).max(SYNC_MAX_OPS),
});
export class PushBodyDto extends createZodDto(pushBodySchema) {}

/** `GET /api/sync/pull`. */
export const pullQuerySchema = z.object({
  since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.coerce.number().int().min(1).max(SYNC_PULL_MAX_LIMIT).default(SYNC_PULL_DEFAULT_LIMIT),
  clientSchemaVersion: z.coerce.number().int().min(1).optional(),
});
export class PullQueryDto extends createZodDto(pullQuerySchema) {}

const isoDate = z.iso.datetime({ offset: true });
const gameId = z.string().trim().min(1).max(64);

/** A result payload (version 1): the local store's `GameResult`. */
export const resultPayloadSchema = z.object({
  id: z.uuid(),
  profileId: z.uuid(),
  gameId,
  sessionId: z.string().min(1).max(64),
  mode: z.string().max(64),
  seed: z.number(),
  outcome: z.enum(['won', 'lost', 'abandoned']),
  score: z.number().optional(),
  moves: z.number().optional(),
  activeTimeMs: z.number().optional(),
  data: z.unknown(),
  finishedAt: isoDate,
});
export type ResultPayload = z.infer<typeof resultPayloadSchema>;

/** An achievement unlock payload (version 1): the local store's `AchievementUnlock`. */
export const achievementPayloadSchema = z.object({
  id: z.uuid(),
  profileId: z.uuid(),
  gameId,
  achievementId: z.string().trim().min(1).max(128),
  unlockedAt: isoDate,
});
export type AchievementPayload = z.infer<typeof achievementPayloadSchema>;

/** A setting payload (version 1): a profile or game setting, or its tombstone. Global settings never sync. */
export const settingPayloadSchema = z.object({
  id: z.string().max(64).optional(),
  scope: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('profile'), profileId: z.uuid() }),
    z.object({ kind: z.literal('game'), profileId: z.uuid(), gameId }),
  ]),
  key: z.string().min(1).max(128),
  value: z.unknown(),
  updatedAt: isoDate,
  deleted: z.boolean().default(false),
});
export type SettingPayload = z.infer<typeof settingPayloadSchema>;

/** Why one operation of a push was rejected. A rejected operation is final: the client drops it. */
export type RejectCode = 'invalid_op' | 'unsupported_payload_version' | 'payload_too_large' | 'invalid_payload';

export interface PushResponse {
  acked: string[];
  rejected: Array<{ opId: string; code: RejectCode }>;
  serverRevision: number;
}

/** One changed record in a pull. */
export interface PullRecord {
  revision: number;
  entity: SyncEntity;
  profileKey: string;
  entityId: string;
  payloadVersion: number;
  payload: unknown;
}

export interface PullResponse {
  records: PullRecord[];
  /** Pass as `since` next time. */
  nextSince: number;
  hasMore: boolean;
  /** The user's latest revision. A client whose `since` is above it resets to 0 (the server's data was reset or restored). */
  serverRevision: number;
}
