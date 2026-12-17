import { ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { registerErrorCode } from '@marinoscar/platform-api/core';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import {
  achievementPayloadSchema,
  resultPayloadSchema,
  settingPayloadSchema,
  SYNC_MAX_PAYLOAD_BYTES,
  SYNC_MIN_CLIENT_SCHEMA_VERSION,
  SYNC_PAYLOAD_VERSION,
  SYNC_SCHEMA_VERSION,
  type PullRecord,
  type PullResponse,
  type PushOp,
  type PushResponse,
  type RejectCode,
  type SyncEntity,
} from './sync.schemas';

registerErrorCode({ code: 'SYNC_CLIENT_NEWER', status: 409, description: 'The client speaks a newer sync protocol than this server; it defers sync.' });
registerErrorCode({ code: 'SYNC_CLIENT_TOO_OLD', status: 426, description: 'The client speaks a sync protocol older than this server supports; it defers sync.' });

/** Throws when the client's protocol version is outside what this server speaks (both mean "defer sync"). */
export function assertClientSchemaVersion(version: number | undefined): void {
  if (version === undefined) return;
  if (version > SYNC_SCHEMA_VERSION) {
    throw new ConflictException({
      code: 'SYNC_CLIENT_NEWER',
      message: 'This server does not know the sync protocol of this app version yet; sync is deferred.',
      details: { code: 'client_newer', serverSchemaVersion: SYNC_SCHEMA_VERSION, minClientSchemaVersion: SYNC_MIN_CLIENT_SCHEMA_VERSION },
    });
  }
  if (version < SYNC_MIN_CLIENT_SCHEMA_VERSION) {
    throw new HttpException(
      {
        code: 'SYNC_CLIENT_TOO_OLD',
        message: 'This app version is too old to sync with this server; update the app to resume sync.',
        details: { code: 'client_too_old', serverSchemaVersion: SYNC_SCHEMA_VERSION, minClientSchemaVersion: SYNC_MIN_CLIENT_SCHEMA_VERSION },
      },
      426 /* Upgrade Required */,
    );
  }
}

/** JSON with sorted object keys: two payloads are the same content when their canonical texts are equal. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** The user-scoped client's interactive transaction client. */
type ScopedDb = ReturnType<PrismaService['forUser']>;
type Tx = Parameters<Extract<Parameters<ScopedDb['$transaction']>[0], (...args: never[]) => unknown>>[0];

/** A validated operation, ready to apply. */
type Parsed =
  | { entity: 'result'; op: PushOp; payload: ReturnType<typeof resultPayloadSchema.parse> }
  | { entity: 'achievement'; op: PushOp; payload: ReturnType<typeof achievementPayloadSchema.parse> }
  | { entity: 'setting'; op: PushOp; payload: ReturnType<typeof settingPayloadSchema.parse> };

/** Checks one operation; returns the reason it is rejected, or the parsed payload. */
export function parseOp(op: PushOp): { ok: true; parsed: Parsed } | { ok: false; code: RejectCode } {
  if (!['result', 'achievement', 'setting'].includes(op.entity)) return { ok: false, code: 'invalid_op' };
  if (op.payloadVersion !== SYNC_PAYLOAD_VERSION) return { ok: false, code: 'unsupported_payload_version' };
  let size: number;
  try {
    size = Buffer.byteLength(JSON.stringify(op.payload) ?? '', 'utf8');
  } catch {
    return { ok: false, code: 'invalid_payload' };
  }
  if (size > SYNC_MAX_PAYLOAD_BYTES) return { ok: false, code: 'payload_too_large' };
  const entity = op.entity as SyncEntity;
  if (entity === 'result') {
    const parsed = resultPayloadSchema.safeParse(op.payload);
    if (!parsed.success || parsed.data.id !== op.entityId || parsed.data.profileId !== op.profileKey) return { ok: false, code: 'invalid_payload' };
    return { ok: true, parsed: { entity, op, payload: parsed.data } };
  }
  if (entity === 'achievement') {
    const parsed = achievementPayloadSchema.safeParse(op.payload);
    if (!parsed.success || parsed.data.id !== op.entityId || parsed.data.profileId !== op.profileKey) return { ok: false, code: 'invalid_payload' };
    return { ok: true, parsed: { entity, op, payload: parsed.data } };
  }
  const parsed = settingPayloadSchema.safeParse(op.payload);
  if (!parsed.success || parsed.data.scope.profileId !== op.profileKey) return { ok: false, code: 'invalid_payload' };
  return { ok: true, parsed: { entity, op, payload: parsed.data } };
}

/** The server's key for a setting's scope within its profile. */
export function settingScopeKey(scope: { kind: 'profile' } | { kind: 'game'; gameId: string }): string {
  return scope.kind === 'profile' ? 'profile' : `game:${scope.gameId}`;
}

/**
 * Backup sync (docs/sync.md). Every query goes through `forUser()`, so a
 * user's records are only ever read or written by that user, whatever ids a
 * client sends; every key also starts with the user id, so two accounts never
 * collide on the same client ids.
 *
 * A push runs in one transaction that first locks the user's revision counter
 * (`SyncCursor`), so a user's pushes are serialized and their revisions commit
 * in order: a pull never skips a revision that commits later.
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  async push(userId: string, ops: readonly PushOp[]): Promise<PushResponse> {
    const acked: string[] = [];
    const rejected: PushResponse['rejected'] = [];
    const valid: Parsed[] = [];
    const seen = new Set<string>();
    for (const op of ops) {
      if (seen.has(op.opId)) continue; // the same op twice in one batch: applied once, acked once
      seen.add(op.opId);
      const checked = parseOp(op);
      if (checked.ok) valid.push(checked.parsed);
      else rejected.push({ opId: op.opId, code: checked.code });
    }

    const db = this.prisma.forUser({ userId });
    const serverRevision = await db.$transaction(
      async (tx) => {
        let revision = await this.lockCursor(tx, userId);
        const next = () => (revision += 1n);
        for (const item of valid) {
          const done = await tx.syncOperation.findUnique({ where: { userId_opId: { userId, opId: item.op.opId } } });
          if (!done) {
            await this.apply(tx, userId, item, next);
            await tx.syncOperation.create({ data: { userId, opId: item.op.opId } });
          }
          acked.push(item.op.opId);
        }
        await tx.syncCursor.update({ where: { userId }, data: { revision } });
        return revision;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    return { acked, rejected, serverRevision: Number(serverRevision) };
  }

  async pull(userId: string, since: number, limit: number): Promise<PullResponse> {
    const db = this.prisma.forUser({ userId });
    const after = BigInt(since);
    const page = { where: { userId, serverRevision: { gt: after } }, orderBy: { serverRevision: 'asc' as const }, take: limit + 1 };
    const [results, achievements, settings, cursor] = await Promise.all([
      db.syncResult.findMany(page),
      db.syncAchievement.findMany(page),
      db.syncSetting.findMany(page),
      db.syncCursor.findUnique({ where: { userId } }),
    ]);
    const all: PullRecord[] = [
      ...results.map((r) => record('result', r.serverRevision, r.profileKey, r.id, r.payloadVersion, r.payload)),
      ...achievements.map((a) => record('achievement', a.serverRevision, a.profileKey, (a.payload as { id?: string }).id ?? a.id, a.payloadVersion, a.payload)),
      ...settings.map((s) =>
        record('setting', s.serverRevision, s.profileKey, s.id, s.payloadVersion, {
          scope: s.scopeKey === 'profile' ? { kind: 'profile', profileId: s.profileKey } : { kind: 'game', profileId: s.profileKey, gameId: s.scopeKey.slice('game:'.length) },
          key: s.key,
          value: s.value,
          updatedAt: s.clientUpdatedAt.toISOString(),
          deleted: s.deleted,
        }),
      ),
    ].sort((a, b) => a.revision - b.revision);
    const records = all.slice(0, limit);
    const hasMore = all.length > limit;
    const nextSince = records.length > 0 ? records[records.length - 1].revision : since;
    return { records, nextSince, hasMore, serverRevision: Number(cursor?.revision ?? 0n) };
  }

  /** Creates the user's counter on first use and locks it for the rest of the transaction; returns its value. */
  private async lockCursor(tx: Tx, userId: string): Promise<bigint> {
    await tx.syncCursor.createMany({ data: [{ userId, revision: 0n }], skipDuplicates: true });
    // An update takes the row lock: concurrent pushes of this user wait here until this one commits.
    const cursor = await tx.syncCursor.update({ where: { userId }, data: { revision: { increment: 0 } } });
    return cursor.revision;
  }

  private async apply(tx: Tx, userId: string, item: Parsed, next: () => bigint): Promise<void> {
    const { op } = item;
    if (item.entity === 'result') {
      const existing = await tx.syncResult.findUnique({ where: { userId_id: { userId, id: item.payload.id } } });
      if (existing) {
        // Results are immutable: the first copy stays. A different copy is logged by id, never by content.
        if (canonicalJson(existing.payload) !== canonicalJson(item.payload)) {
          this.logger.warn(`sync: result ${item.payload.id} pushed again with different content (op ${op.opId}); the first copy is kept`);
        }
        return;
      }
      await tx.syncResult.create({
        data: {
          userId,
          id: item.payload.id,
          profileKey: op.profileKey,
          gameId: item.payload.gameId,
          payload: item.payload as Prisma.InputJsonValue,
          payloadVersion: op.payloadVersion,
          serverRevision: next(),
        },
      });
      return;
    }

    if (item.entity === 'achievement') {
      const key = { userId, profileKey: op.profileKey, gameId: item.payload.gameId, achievementId: item.payload.achievementId };
      const existing = await tx.syncAchievement.findUnique({ where: { userId_profileKey_gameId_achievementId: key } });
      const unlockedAt = new Date(item.payload.unlockedAt);
      if (!existing) {
        await tx.syncAchievement.create({
          data: { ...key, unlockedAt, payload: item.payload as Prisma.InputJsonValue, payloadVersion: op.payloadVersion, serverRevision: next() },
        });
      } else if (unlockedAt < existing.unlockedAt) {
        // A set: one unlock per achievement; the earliest unlock is the one kept.
        await tx.syncAchievement.update({
          where: { id: existing.id },
          data: { unlockedAt, payload: item.payload as Prisma.InputJsonValue, payloadVersion: op.payloadVersion, serverRevision: next() },
        });
      }
      return;
    }

    const payload = item.payload;
    const key = { userId, profileKey: op.profileKey, scopeKey: settingScopeKey(payload.scope), key: payload.key };
    const clientUpdatedAt = new Date(payload.updatedAt);
    const value = (payload.deleted ? null : (payload.value ?? null)) as Prisma.InputJsonValue;
    const existing = await tx.syncSetting.findUnique({ where: { userId_profileKey_scopeKey_key: key } });
    if (!existing) {
      await tx.syncSetting.create({
        data: { ...key, value, deleted: payload.deleted, clientUpdatedAt, payloadVersion: op.payloadVersion, serverRevision: next() },
      });
    } else if (clientUpdatedAt > existing.clientUpdatedAt) {
      // Per field (one setting key), the last writer by the client's time wins; the server's revision orders the pull.
      await tx.syncSetting.update({
        where: { id: existing.id },
        data: { value, deleted: payload.deleted, clientUpdatedAt, payloadVersion: op.payloadVersion, serverRevision: next() },
      });
    }
  }
}

function record(entity: SyncEntity, revision: bigint, profileKey: string, entityId: string, payloadVersion: number, payload: unknown): PullRecord {
  return { revision: Number(revision), entity, profileKey, entityId, payloadVersion, payload };
}
