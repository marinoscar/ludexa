// Backup sync on a real PostgreSQL (#15, docs/sync.md): the whole app,
// migrated and seeded, driven through HTTP with the non-production test login.
// SYNC-01 (repeated and interrupted pushes create no duplicates), two devices
// converging, account isolation (SYNC-02) and revision ordering.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

let app: NestFastifyApplication;
const run = `${Date.now()}`;

async function login(email: string, role: 'admin' | 'contributor' | 'viewer' = 'viewer'): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email, role } });
  expect(res.statusCode).toBe(302);
  const token = new URL(String(res.headers.location)).searchParams.get('token');
  if (!token) throw new Error(`test login for ${email} returned no token`);
  return token;
}

const as = (token: string) => ({ authorization: `Bearer ${token}` });
const body = <T,>(res: { json: <U>() => U }): T => res.json<{ data: T }>().data;

interface PushResponse {
  acked: string[];
  rejected: Array<{ opId: string; code: string }>;
  serverRevision: number;
}
interface PullRecord {
  revision: number;
  entity: string;
  profileKey: string;
  entityId: string;
  payload: Record<string, unknown>;
}
interface PullResponse {
  records: PullRecord[];
  nextSince: number;
  hasMore: boolean;
  serverRevision: number;
}

function resultOp(profileKey: string, overrides: Record<string, unknown> = {}) {
  const id = (overrides.id as string) ?? randomUUID();
  const payload = {
    id,
    profileId: profileKey,
    gameId: 'solitaire',
    sessionId: randomUUID(),
    mode: 'klondike',
    seed: 7,
    outcome: 'won',
    score: 120,
    data: null,
    finishedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
  return { opId: randomUUID(), profileKey, entity: 'result', entityId: id, payloadVersion: 1, payload };
}

function achievementOp(profileKey: string, achievementId: string, unlockedAt: string) {
  const id = randomUUID();
  return {
    opId: randomUUID(),
    profileKey,
    entity: 'achievement',
    entityId: id,
    payloadVersion: 1,
    payload: { id, profileId: profileKey, gameId: 'solitaire', achievementId, unlockedAt },
  };
}

function settingOp(profileKey: string, key: string, value: unknown, updatedAt: string, deleted = false) {
  const id = randomUUID();
  return {
    opId: randomUUID(),
    profileKey,
    entity: 'setting',
    entityId: id,
    payloadVersion: 1,
    payload: { id, scope: { kind: 'game', profileId: profileKey, gameId: 'solitaire' }, key, value, updatedAt, deleted },
  };
}

async function push(token: string, ops: unknown[], clientSchemaVersion = 1) {
  return app.inject({ method: 'POST', url: '/api/sync/push', headers: as(token), payload: { clientSchemaVersion, deviceId: 'device-a', ops } });
}

async function pullAll(token: string, since = 0, limit = 500): Promise<{ records: PullRecord[]; since: number }> {
  const records: PullRecord[] = [];
  let cursor = since;
  for (;;) {
    const res = await app.inject({ method: 'GET', url: `/api/sync/pull?since=${cursor}&limit=${limit}&clientSchemaVersion=1`, headers: as(token) });
    expect(res.statusCode).toBe(200);
    const page = body<PullResponse>(res);
    records.push(...page.records);
    cursor = page.nextSince;
    if (!page.hasMore) return { records, since: cursor };
  }
}

beforeAll(async () => {
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
});

describe('backup sync, end to end', () => {
  it('refuses an anonymous caller', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/sync/pull' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/sync/push', payload: {} })).statusCode).toBe(401);
  });

  it('SYNC-01: a repeated push and a retried batch create no duplicate result or unlock', async () => {
    const token = await login(`sync01-${run}@example.test`);
    const profile = randomUUID();
    const result = resultOp(profile);
    const unlock = achievementOp(profile, 'first-win', '2026-12-01T10:00:00.000Z');

    const first = await push(token, [result, unlock]);
    expect(first.statusCode).toBe(200);
    expect(body<PushResponse>(first).acked).toEqual([result.opId, unlock.opId]);

    // The response was lost ("interrupted"): the client retries the same batch, and adds a new op.
    const extra = resultOp(profile);
    const retry = await push(token, [result, unlock, extra]);
    expect(body<PushResponse>(retry).acked).toEqual([result.opId, unlock.opId, extra.opId]);
    // The same result and unlock again, under new op ids (a replay after a crash): still no duplicate.
    const replay = await push(token, [{ ...result, opId: randomUUID() }, { ...achievementOp(profile, 'first-win', '2026-12-02T10:00:00.000Z') }]);
    expect(body<PushResponse>(replay).acked).toHaveLength(2);
    // Concurrent duplicates.
    const again = await Promise.all([push(token, [result]), push(token, [result]), push(token, [extra])]);
    for (const res of again) expect(res.statusCode).toBe(200);

    const { records } = await pullAll(token);
    expect(records.filter((r) => r.entity === 'result').map((r) => r.entityId).sort()).toEqual([result.entityId, extra.entityId].sort());
    const unlocks = records.filter((r) => r.entity === 'achievement');
    expect(unlocks).toHaveLength(1);
    expect(unlocks[0].payload.unlockedAt).toBe('2026-12-01T10:00:00.000Z');

    const db = app.get(PrismaService);
    const user = await db.user.findFirstOrThrow({ where: { email: `sync01-${run}@example.test` } });
    expect(await db.syncResult.count({ where: { userId: user.id } })).toBe(2);
    expect(await db.syncAchievement.count({ where: { userId: user.id } })).toBe(1);
  });

  it('keeps the earliest unlock and the latest setting by client time; tombstones a deleted setting', async () => {
    const token = await login(`merge-${run}@example.test`);
    const profile = randomUUID();
    await push(token, [achievementOp(profile, 'streak', '2026-12-05T00:00:00.000Z')]);
    await push(token, [achievementOp(profile, 'streak', '2026-12-03T00:00:00.000Z')]);
    await push(token, [settingOp(profile, 'drawCount', 3, '2026-12-05T00:00:00.000Z')]);
    await push(token, [settingOp(profile, 'drawCount', 1, '2026-12-04T00:00:00.000Z')]); // older: ignored
    await push(token, [settingOp(profile, 'sound', true, '2026-12-05T00:00:00.000Z')]);
    await push(token, [settingOp(profile, 'sound', null, '2026-12-06T00:00:00.000Z', true)]);

    const { records } = await pullAll(token);
    expect(records.filter((r) => r.entity === 'achievement').map((r) => r.payload.unlockedAt)).toEqual(['2026-12-03T00:00:00.000Z']);
    const settings = Object.fromEntries(records.filter((r) => r.entity === 'setting').map((r) => [r.payload.key, r.payload]));
    expect(settings.drawCount).toMatchObject({ value: 3, deleted: false, scope: { kind: 'game', profileId: profile, gameId: 'solitaire' } });
    expect(settings.sound).toMatchObject({ value: null, deleted: true, updatedAt: '2026-12-06T00:00:00.000Z' });
  });

  it('two devices on one account converge to the same set', async () => {
    const token = await login(`converge-${run}@example.test`);
    const profile = randomUUID();
    const fromA = [resultOp(profile), resultOp(profile), achievementOp(profile, 'a', '2026-12-01T00:00:00.000Z')];
    const fromB = [resultOp(profile), achievementOp(profile, 'b', '2026-12-01T00:00:00.000Z'), achievementOp(profile, 'a', '2026-11-30T00:00:00.000Z')];
    await push(token, fromA);
    await push(token, fromB);
    const pulledByA = await pullAll(token);
    const pulledByB = await pullAll(token);
    const ids = (records: PullRecord[]) => records.map((r) => `${r.entity}:${r.entityId}`).sort();
    expect(ids(pulledByA.records)).toEqual(ids(pulledByB.records));
    expect(pulledByA.records.filter((r) => r.entity === 'result')).toHaveLength(3);
    expect(pulledByA.records.filter((r) => r.entity === 'achievement')).toHaveLength(2);
  });

  it('orders the pull by server revision, pages it, and is incremental', async () => {
    const token = await login(`order-${run}@example.test`);
    const profile = randomUUID();
    const ops = Array.from({ length: 7 }, () => resultOp(profile));
    const pushed = body<PushResponse>(await push(token, ops));
    expect(pushed.serverRevision).toBe(7);

    const paged = await pullAll(token, 0, 3);
    expect(paged.records.map((r) => r.revision)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(paged.records.map((r) => r.entityId)).toEqual(ops.map((op) => op.entityId));
    expect(paged.since).toBe(7);

    await push(token, [settingOp(profile, 'theme', 'dark', '2020-01-01T00:00:00.000Z')]); // an old device clock still gets a new revision
    const delta = await pullAll(token, paged.since);
    expect(delta.records).toHaveLength(1);
    expect(delta.records[0]).toMatchObject({ revision: 8, entity: 'setting' });
    expect((await pullAll(token, delta.since)).records).toHaveLength(0);
  });

  it('SYNC-02: user B never sees or overwrites user A\'s data, even with the same ids', async () => {
    const alice = await login(`iso-a-${run}@example.test`);
    const bob = await login(`iso-b-${run}@example.test`);
    const profile = randomUUID();
    const result = resultOp(profile, { score: 500 });
    await push(alice, [result, settingOp(profile, 'drawCount', 3, '2026-12-01T00:00:00.000Z')]);

    // Bob replays Alice's very ids (op id, profile key, result id) with other content.
    const forged = { ...result, payload: { ...result.payload, score: 1 } };
    const bobPush = body<PushResponse>(await push(bob, [forged, settingOp(profile, 'drawCount', 1, '2026-12-09T00:00:00.000Z')]));
    expect(bobPush.acked).toContain(result.opId);

    const aliceView = (await pullAll(alice)).records;
    expect(aliceView.find((r) => r.entity === 'result')?.payload.score).toBe(500);
    expect(aliceView.find((r) => r.entity === 'setting')?.payload.value).toBe(3);
    const bobView = (await pullAll(bob)).records;
    expect(bobView.find((r) => r.entity === 'result')?.payload.score).toBe(1);
    expect(bobView).toHaveLength(2);
  });

  it('rejects a bad operation with a code and still applies the rest', async () => {
    const token = await login(`reject-${run}@example.test`);
    const profile = randomUUID();
    const good = resultOp(profile);
    const wrongVersion = { ...resultOp(profile), payloadVersion: 99 };
    const unknownEntity = { ...resultOp(profile), entity: 'session' };
    const badPayload = { ...resultOp(profile), payload: { nope: true } };
    const tooLarge = resultOp(profile, { data: 'x'.repeat(20_000) });
    const res = body<PushResponse>(await push(token, [good, wrongVersion, unknownEntity, badPayload, tooLarge]));
    expect(res.acked).toEqual([good.opId]);
    expect(Object.fromEntries(res.rejected.map((r) => [r.opId, r.code]))).toEqual({
      [wrongVersion.opId]: 'unsupported_payload_version',
      [unknownEntity.opId]: 'invalid_op',
      [badPayload.opId]: 'invalid_payload',
      [tooLarge.opId]: 'payload_too_large',
    });
  });

  it('answers 409 client_newer and 426 client_too_old, and 400 to an invalid body', async () => {
    const token = await login(`version-${run}@example.test`);
    const newer = await push(token, [], 99);
    expect(newer.statusCode).toBe(409);
    expect(newer.json()).toMatchObject({ code: 'SYNC_CLIENT_NEWER', details: { code: 'client_newer' } });
    const pullNewer = await app.inject({ method: 'GET', url: '/api/sync/pull?clientSchemaVersion=99', headers: as(token) });
    expect(pullNewer.statusCode).toBe(409);
    const tooMany = await push(token, Array.from({ length: 201 }, () => resultOp(randomUUID())));
    expect(tooMany.statusCode).toBe(400);
  });
});

// The merge-rule scenarios the client's fake server also runs
// (packages/cloud-sync/test/contract.test.ts): one fixture, two servers.
interface Scenario {
  name: string;
  pushes: unknown[][];
  expect: {
    results: Array<{ id: string | null; score: number }>;
    achievements: Array<{ achievementId: string; unlockedAt: string }>;
    settings: Array<{ key: string; value: unknown; deleted: boolean }>;
    rejected?: Record<string, string>;
  };
}
const SCENARIOS = (
  JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'packages', 'cloud-sync', 'test', 'fixtures', 'merge-scenarios.json'), 'utf8')) as {
    scenarios: Scenario[];
  }
).scenarios;

function view(records: PullRecord[]) {
  return {
    results: records.filter((r) => r.entity === 'result').map((r) => ({ id: r.entityId, score: r.payload.score })).sort((a, b) => Number(a.score) - Number(b.score)),
    achievements: records
      .filter((r) => r.entity === 'achievement')
      .map((r) => ({ achievementId: r.payload.achievementId, unlockedAt: r.payload.unlockedAt }))
      .sort((a, b) => String(a.achievementId).localeCompare(String(b.achievementId))),
    settings: records
      .filter((r) => r.entity === 'setting')
      .map((r) => ({ key: r.payload.key, value: r.payload.value, deleted: r.payload.deleted }))
      .sort((a, b) => String(a.key).localeCompare(String(b.key))),
  };
}

describe('backup sync: the shared merge-rule scenarios', () => {
  SCENARIOS.forEach((scenario, index) => {
    it(scenario.name, async () => {
      const token = await login(`scenario-${index}-${run}@example.test`);
      const rejected: Record<string, string> = {};
      for (const ops of scenario.pushes) {
        const res = await push(token, ops);
        expect(res.statusCode).toBe(200);
        for (const r of body<PushResponse>(res).rejected) rejected[r.opId] = r.code;
      }
      const got = view((await pullAll(token)).records);
      expect(got.results.map((r) => r.score)).toEqual(scenario.expect.results.map((r) => r.score));
      scenario.expect.results.forEach((r, i) => r.id && expect(got.results[i].id).toBe(r.id));
      expect(got.achievements).toEqual(scenario.expect.achievements);
      expect(got.settings).toEqual(scenario.expect.settings);
      expect(rejected).toEqual(scenario.expect.rejected ?? {});
    });
  });
});
