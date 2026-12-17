import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';

import type { PrismaService } from '../src/prisma/prisma.service';
import { pushBodySchema, pullQuerySchema, SYNC_SCHEMA_VERSION } from '../src/sync/sync.schemas';
import { assertClientSchemaVersion, canonicalJson, parseOp, settingScopeKey, SyncService } from '../src/sync/sync.service';

/**
 * A `PrismaService` whose user-scoped client keeps the sync tables in memory,
 * enough for the service's own logic (ledger, merge rules, revisions). The
 * real database, the scoped client and the row lock are proven by
 * `sync.db.spec.ts`.
 */
function fakePrisma() {
  const results = new Map<string, Record<string, unknown>>();
  const achievements = new Map<string, Record<string, unknown>>();
  const settings = new Map<string, Record<string, unknown>>();
  const ops = new Set<string>();
  let cursor: bigint | undefined;
  const scopes: unknown[] = [];
  const tx = {
    syncCursor: {
      createMany: jest.fn(async () => {
        cursor ??= 0n;
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: { data: { revision: bigint | { increment: number } } }) => {
        if (typeof data.revision === 'bigint') cursor = data.revision;
        return { revision: cursor };
      }),
      findUnique: jest.fn(async () => (cursor === undefined ? null : { revision: cursor })),
    },
    syncOperation: {
      findUnique: jest.fn(async ({ where }: { where: { userId_opId: { userId: string; opId: string } } }) =>
        ops.has(`${where.userId_opId.userId}:${where.userId_opId.opId}`) ? {} : null,
      ),
      create: jest.fn(async ({ data }: { data: { userId: string; opId: string } }) => ops.add(`${data.userId}:${data.opId}`)),
    },
    syncResult: {
      findUnique: jest.fn(async ({ where }: { where: { userId_id: { userId: string; id: string } } }) => results.get(`${where.userId_id.userId}:${where.userId_id.id}`) ?? null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => results.set(`${data.userId}:${data.id}`, data)),
    },
    syncAchievement: {
      findUnique: jest.fn(async ({ where }: { where: { userId_profileKey_gameId_achievementId: Record<string, string> } }) => {
        const k = where.userId_profileKey_gameId_achievementId;
        return achievements.get(`${k.userId}:${k.profileKey}:${k.gameId}:${k.achievementId}`) ?? null;
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) =>
        achievements.set(`${data.userId}:${data.profileKey}:${data.gameId}:${data.achievementId}`, { ...data, id: randomUUID() }),
      ),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        for (const [k, v] of achievements) if (v.id === where.id) achievements.set(k, { ...v, ...data });
      }),
    },
    syncSetting: {
      findUnique: jest.fn(async ({ where }: { where: { userId_profileKey_scopeKey_key: Record<string, string> } }) => {
        const k = where.userId_profileKey_scopeKey_key;
        return settings.get(`${k.userId}:${k.profileKey}:${k.scopeKey}:${k.key}`) ?? null;
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) =>
        settings.set(`${data.userId}:${data.profileKey}:${data.scopeKey}:${data.key}`, { ...data, id: randomUUID() }),
      ),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        for (const [k, v] of settings) if (v.id === where.id) settings.set(k, { ...v, ...data });
      }),
    },
  };
  const client = { ...tx, $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
  const forUser = jest.fn((scope: unknown) => {
    scopes.push(scope);
    return client;
  });
  return { prisma: { forUser } as unknown as PrismaService, results, achievements, settings, scopes, tx };
}

const profile = randomUUID();

function resultOp(id = randomUUID(), extra: Record<string, unknown> = {}) {
  return {
    opId: randomUUID(),
    profileKey: profile,
    entity: 'result',
    entityId: id,
    payloadVersion: 1,
    payload: { id, profileId: profile, gameId: 'bingo', sessionId: 's1', mode: '75', seed: 1, outcome: 'won', data: null, finishedAt: '2026-12-01T00:00:00.000Z', ...extra },
  };
}

function settingOp(key: string, value: unknown, updatedAt: string) {
  return {
    opId: randomUUID(),
    profileKey: profile,
    entity: 'setting',
    entityId: randomUUID(),
    payloadVersion: 1,
    payload: { scope: { kind: 'profile', profileId: profile }, key, value, updatedAt, deleted: false },
  };
}

describe('sync protocol checks', () => {
  it('defers a newer client with 409 and an older one with 426, accepts the current one', () => {
    expect(() => assertClientSchemaVersion(SYNC_SCHEMA_VERSION)).not.toThrow();
    expect(() => assertClientSchemaVersion(undefined)).not.toThrow();
    const newer = (() => {
      try {
        assertClientSchemaVersion(SYNC_SCHEMA_VERSION + 1);
      } catch (error) {
        return error as HttpException;
      }
    })();
    expect(newer?.getStatus()).toBe(409);
    expect(newer?.getResponse()).toMatchObject({ details: { code: 'client_newer' } });
    const older = (() => {
      try {
        assertClientSchemaVersion(0);
      } catch (error) {
        return error as HttpException;
      }
    })();
    expect(older?.getStatus()).toBe(426);
    expect(older?.getResponse()).toMatchObject({ details: { code: 'client_too_old' } });
  });

  it('validates the push envelope and the pull query', () => {
    expect(pushBodySchema.safeParse({ clientSchemaVersion: 1, deviceId: 'd', ops: [resultOp()] }).success).toBe(true);
    expect(pushBodySchema.safeParse({ clientSchemaVersion: 1, deviceId: 'd', ops: Array.from({ length: 201 }, () => resultOp()) }).success).toBe(false);
    expect(pushBodySchema.safeParse({ clientSchemaVersion: 1, deviceId: 'd', ops: [{ ...resultOp(), opId: 'not-a-uuid' }] }).success).toBe(false);
    expect(pullQuerySchema.parse({})).toEqual({ since: 0, limit: 200 });
    expect(pullQuerySchema.safeParse({ limit: '501' }).success).toBe(false);
  });

  it('rejects one bad operation with a code', () => {
    expect(parseOp({ ...resultOp(), entity: 'session' })).toEqual({ ok: false, code: 'invalid_op' });
    expect(parseOp({ ...resultOp(), payloadVersion: 2 })).toEqual({ ok: false, code: 'unsupported_payload_version' });
    expect(parseOp(resultOp(undefined, { data: 'x'.repeat(17_000) }))).toEqual({ ok: false, code: 'payload_too_large' });
    expect(parseOp({ ...resultOp(), entityId: randomUUID() })).toEqual({ ok: false, code: 'invalid_payload' });
    expect(parseOp({ ...resultOp(), profileKey: randomUUID() })).toEqual({ ok: false, code: 'invalid_payload' });
    expect(parseOp(resultOp()).ok).toBe(true);
  });

  it('compares payloads by content, whatever the key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, { f: 1, e: 2 }] } })).toBe(canonicalJson({ a: { c: [1, { e: 2, f: 1 }], d: 2 }, b: 1 }));
    expect(settingScopeKey({ kind: 'profile' })).toBe('profile');
    expect(settingScopeKey({ kind: 'game', gameId: 'bingo' })).toBe('game:bingo');
  });
});

describe('SyncService', () => {
  it('works through the caller-scoped client only', async () => {
    const fake = fakePrisma();
    const service = new SyncService(fake.prisma);
    await service.push('u1', [resultOp()]);
    await service.pull('u1', 0, 10).catch(() => undefined);
    expect(fake.scopes.every((scope) => JSON.stringify(scope) === JSON.stringify({ userId: 'u1' }))).toBe(true);
  });

  it('acks a repeated operation without applying it twice, and assigns one revision per change', async () => {
    const fake = fakePrisma();
    const service = new SyncService(fake.prisma);
    const op = resultOp();
    const first = await service.push('u1', [op, op]);
    expect(first).toEqual({ acked: [op.opId], rejected: [], serverRevision: 1 });
    const again = await service.push('u1', [op]);
    expect(again).toEqual({ acked: [op.opId], rejected: [], serverRevision: 1 });
    expect(fake.tx.syncResult.create).toHaveBeenCalledTimes(1);
  });

  it('keeps the first copy of a result pushed again with other content', async () => {
    const fake = fakePrisma();
    const service = new SyncService(fake.prisma);
    const id = randomUUID();
    await service.push('u1', [resultOp(id, { score: 10 })]);
    const res = await service.push('u1', [resultOp(id, { score: 99 })]);
    expect(res.acked).toHaveLength(1);
    expect(res.serverRevision).toBe(1);
    expect((fake.results.get(`u1:${id}`)?.payload as { score: number }).score).toBe(10);
  });

  it('applies a setting only when it is newer by the client clock', async () => {
    const fake = fakePrisma();
    const service = new SyncService(fake.prisma);
    await service.push('u1', [settingOp('sound', true, '2026-12-02T00:00:00.000Z')]);
    const older = await service.push('u1', [settingOp('sound', false, '2026-12-01T00:00:00.000Z')]);
    expect(older.serverRevision).toBe(1);
    const newer = await service.push('u1', [settingOp('sound', false, '2026-12-03T00:00:00.000Z')]);
    expect(newer.serverRevision).toBe(2);
    expect([...fake.settings.values()][0]).toMatchObject({ value: false, serverRevision: 2n });
  });
});
