// Restore on a first sign-in (#139, docs/accounts.md, "Players"), end to end
// against the real API and database: device 1 backs up a player's profile with
// the app's own sync client and local store; device 2, signed in to the same
// account, pulls it down before it plays (what the web app's restore runs),
// and gets the profile, its finished games and its achievements. Another
// account never receives them. Invented accounts only (`@example.test`).
import 'fake-indexeddb/auto';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createSyncClient, type PullResponse, type PushRequest, type PushResponse, type SyncTransport } from '@ludexa/cloud-sync';
import { createDexieStore } from '@ludexa/local-storage';

import { createApp } from '../src/main';

let app: NestFastifyApplication;
const run = `${Date.now()}`;

async function login(email: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email, role: 'viewer' } });
  expect(res.statusCode).toBe(302);
  const token = new URL(String(res.headers.location)).searchParams.get('token');
  if (!token) throw new Error(`test login for ${email} returned no token`);
  return token;
}

/** The app's sync transport, over the real API in this process. */
function transportFor(token: string): SyncTransport {
  return {
    async push(body: PushRequest): Promise<PushResponse> {
      const res = await app.inject({ method: 'POST', url: '/api/sync/push', headers: { authorization: `Bearer ${token}` }, payload: body as unknown as Record<string, unknown> });
      expect(res.statusCode).toBe(200);
      return res.json<{ data: PushResponse }>().data;
    },
    async pull(since: number, limit: number): Promise<PullResponse> {
      const res = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?since=${since}&limit=${limit}&clientSchemaVersion=1`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(200);
      return res.json<{ data: PullResponse }>().data;
    },
  };
}

let n = 0;
const device = () => createDexieStore({ name: `ludexa-restore-db-${run}-${(n += 1)}` });

beforeAll(async () => {
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
});

describe('restore on a first sign-in, against the real API', () => {
  it('a second device signed in to the same account gets the first device’s profile, results and achievements', async () => {
    const token = await login(`restore-${run}@example.test`);
    const accountId = `account-restore-${run}`;

    // Device 1 plays and backs up.
    const first = device();
    const profile = await first.createProfile({ name: 'Player A' });
    const session = await first.createSession({ profileId: profile.id, gameId: 'solitaire', saveSchemaVersion: 1, mode: 'klondike', seed: 7, state: {} });
    const { result } = await first.recordResult({ profileId: profile.id, sessionId: session.id, gameId: 'solitaire', mode: 'klondike', seed: 7, outcome: 'won', score: 120, data: null });
    await first.unlockAchievement({ profileId: profile.id, gameId: 'solitaire', achievementId: 'first-win' });
    const client1 = createSyncClient({ store: first, transport: transportFor(token), accountId, deviceId: 'device-1' });
    expect(await client1.linkProfile(profile.id)).toEqual({ ok: true });
    expect((await client1.syncNow()).state).toBe('idle');

    // Device 2: a fresh install signs in to the same account and pulls before it plays.
    const second = device();
    await second.ensureDefaultProfile(); // the empty profile every install starts with
    const client2 = createSyncClient({ store: second, transport: transportFor(token), accountId, deviceId: 'device-2' });
    expect((await client2.syncNow()).state).toBe('idle');
    expect(await second.getProfile(profile.id)).toBeDefined();
    expect((await second.listResults(profile.id)).map((r) => r.id)).toEqual([result.id]);
    expect((await second.listAchievements(profile.id)).map((a) => a.achievementId)).toEqual(['first-win']);

    // Pulling again adds nothing twice.
    expect((await client2.syncNow()).state).toBe('idle');
    expect(await second.listResults(profile.id)).toHaveLength(1);
  });

  it('another account signing in on a device gets none of it', async () => {
    const tokenA = await login(`restore-a-${run}@example.test`);
    const tokenB = await login(`restore-b-${run}@example.test`);
    const first = device();
    const profile = await first.createProfile({ name: 'Player A' });
    const session = await first.createSession({ profileId: profile.id, gameId: 'solitaire', saveSchemaVersion: 1, mode: 'klondike', seed: 1, state: {} });
    await first.recordResult({ profileId: profile.id, sessionId: session.id, gameId: 'solitaire', mode: 'klondike', seed: 1, outcome: 'won', score: 1, data: null });
    const clientA = createSyncClient({ store: first, transport: transportFor(tokenA), accountId: `a-${run}`, deviceId: 'device-1' });
    await clientA.linkProfile(profile.id);
    expect((await clientA.syncNow()).state).toBe('idle');

    const other = device();
    const clientB = createSyncClient({ store: other, transport: transportFor(tokenB), accountId: `b-${run}`, deviceId: 'device-2' });
    expect((await clientB.syncNow()).state).toBe('idle');
    expect(await other.getProfile(profile.id)).toBeUndefined();
    expect(await other.listResults(profile.id)).toEqual([]);
  });
});
