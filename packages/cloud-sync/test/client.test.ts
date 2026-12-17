import 'fake-indexeddb/auto';
import { createDexieStore, type LocalStore } from '@ludexa/local-storage';
import { describe, expect, it } from 'vitest';

import { backoffCeilingMs, createSyncClient, syncMetaKeys, type SyncStatus } from '../src/index.js';
import { createFakeSyncServer } from '../src/testing/index.js';
import { client, fakeClock, memoryStore, playOneGame, stats } from './helpers.js';

async function linkedProfile(store: LocalStore, sync: ReturnType<typeof client>) {
  const profile = await store.ensureDefaultProfile();
  expect(await sync.linkProfile(profile.id, { uploadExisting: false })).toEqual({ ok: true });
  return profile;
}

describe('pushing the outbox', () => {
  it('drains the outbox oldest first, then pulls, and reports success', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const transport = server.transport('user-a');
    const store = memoryStore(clock);
    const statuses: SyncStatus[] = [];
    const sync = client(store, transport, clock, { onStatus: (s) => statuses.push(s), batchSize: 2 });
    const profile = await linkedProfile(store, sync);
    for (let i = 1; i <= 3; i += 1) await playOneGame(store, profile.id, i * 10);
    await store.unlockAchievement({ profileId: profile.id, gameId: 'solitaire', achievementId: 'first-win' });
    await store.setSetting({ kind: 'game', profileId: profile.id, gameId: 'solitaire' }, 'drawCount', 3);
    await store.setSetting({ kind: 'global' }, 'theme', 'dark'); // device setting: never synced

    const status = await sync.syncNow();
    expect(status).toMatchObject({ state: 'idle', pending: 0, lastSuccessAt: clock.now().toISOString() });
    expect(statuses.map((s) => s.state)).toEqual(['idle', 'syncing', 'idle']);
    expect(server.counts('user-a')).toMatchObject({ results: 3, achievements: 1, settings: 1 });
    expect(transport.calls.push).toBe(3); // 5 ops in batches of 2
    expect(await store.listOutbox()).toEqual([]);
    expect(await store.getSyncMeta(syncMetaKeys('account-a').lastSuccessAt)).toBe(clock.now().toISOString());
  });

  it('SYNC-01: a lost response, a repeat and a retry create no duplicate result or unlock', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const transport = server.transport('user-a');
    const store = memoryStore(clock);
    const sync = client(store, transport, clock);
    const profile = await linkedProfile(store, sync);
    await playOneGame(store, profile.id, 50);
    await store.unlockAchievement({ profileId: profile.id, gameId: 'solitaire', achievementId: 'first-win' });

    transport.failNext('offline', 'after'); // the server applied the batch; the response never came back
    expect((await sync.syncNow()).state).toBe('offline');
    expect(server.counts('user-a')).toMatchObject({ results: 1, achievements: 1 });
    const waiting = await store.listOutbox();
    expect(waiting.map((e) => e.attempts)).toEqual([1, 1]);

    transport.setRepeat(true); // and the retry is delivered twice
    expect((await sync.syncNow({ ignoreBackoff: true })).state).toBe('idle');
    expect(await store.listOutbox()).toEqual([]);
    expect(server.counts('user-a')).toMatchObject({ results: 1, achievements: 1, operations: 2 });

    // A replay of the same game under a new op id (a crash before the outbox ack): still one result.
    await sync.linkProfile(profile.id); // re-link: uploads everything again
    expect((await sync.syncNow()).state).toBe('idle');
    expect(server.counts('user-a')).toMatchObject({ results: 1, achievements: 1 });
    expect((await stats(store, profile.id)).played).toBe(1);
  });

  it('backs off a failed batch with capped, jittered delays, and waits them out', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const transport = server.transport('user-a');
    const store = memoryStore(clock);
    const sync = client(store, transport, clock, { random: () => 0.999 });
    const profile = await linkedProfile(store, sync);
    await playOneGame(store, profile.id, 5);
    transport.setDown('server', 503);
    const delays: number[] = [];
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      expect((await sync.syncNow({ ignoreBackoff: true })).state).toBe('error');
      const [entry] = await store.listOutbox();
      expect(entry.attempts).toBe(attempt);
      const delay = Date.parse(entry.nextAttemptAt as string) - clock.now().getTime();
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(backoffCeilingMs(attempt));
      delays.push(delay);
    }
    expect(delays[0]).toBeLessThanOrEqual(2_000);
    expect(Math.max(...delays)).toBeLessThanOrEqual(15 * 60_000);
    expect(delays[11]).toBeGreaterThan(14 * 60_000);

    // Not due yet: a normal run sends nothing; once due, it drains.
    transport.setDown(undefined);
    const before = transport.calls.push;
    await sync.syncNow();
    expect(transport.calls.push).toBe(before);
    expect((await store.listOutbox()).length).toBe(1);
    clock.advance(15 * 60_000);
    expect((await sync.syncNow()).state).toBe('idle');
    expect(await store.listOutbox()).toEqual([]);
  });

  it('shares one run between concurrent calls', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const transport = server.transport('user-a');
    const store = memoryStore(clock);
    const sync = client(store, transport, clock);
    const profile = await linkedProfile(store, sync);
    await playOneGame(store, profile.id, 5);
    const [a, b, c] = await Promise.all([sync.syncNow(), sync.syncNow(), sync.syncNow()]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(transport.calls.push).toBe(1);
    expect(transport.calls.pull).toBe(1);
  });
});

describe('OFF-06: offline during play', () => {
  it('leaves the game untouched, grows the outbox, and drains it on reconnection', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const transport = server.transport('user-a');
    const store = memoryStore(clock);
    const sync = client(store, transport, clock);
    const profile = await linkedProfile(store, sync);

    transport.setDown('offline');
    const session = await store.createSession({ profileId: profile.id, gameId: 'solitaire', saveSchemaVersion: 1, mode: 'klondike', seed: 1, state: { moves: [] } });
    const midGame = sync.syncNow(); // a sync attempt in the middle of play
    await store.saveSession(profile.id, session.id, { state: { moves: ['a1'] }, expectedRevision: 1 });
    expect((await midGame).state).toBe('offline');
    const saved = await store.saveSession(profile.id, session.id, { state: { moves: ['a1', 'b2'] }, expectedRevision: 2 });
    const { result } = await store.recordResult({ profileId: profile.id, gameId: 'solitaire', sessionId: session.id, mode: 'klondike', seed: 1, outcome: 'won', score: 80 });
    expect((await sync.syncNow()).state).toBe('offline');
    expect(saved.state).toEqual({ moves: ['a1', 'b2'] });
    expect((await store.getSession(profile.id, session.id))?.status).toBe('finished');
    expect(await store.listResults(profile.id)).toEqual([result]);
    expect((await sync.refreshStatus()).pending).toBe(1);

    transport.setDown(undefined);
    clock.advance(60_000);
    expect(await sync.syncNow()).toMatchObject({ state: 'idle', pending: 0 });
    expect(await store.listResults(profile.id)).toEqual([result]);
    expect(server.counts('user-a').results).toBe(1);
  });
});

describe('failures never reach a caller', () => {
  it('pauses on 401 without throwing and without spending a retry', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const transport = server.transport('user-a');
    const store = memoryStore(clock);
    const sync = client(store, transport, clock);
    const profile = await linkedProfile(store, sync);
    await playOneGame(store, profile.id, 5);
    transport.setDown('unauthorized', 401);
    const status = await sync.syncNow();
    expect(status).toMatchObject({ state: 'paused-unauthorized', pending: 1, lastError: { kind: 'unauthorized' } });
    expect((await store.listOutbox())[0].attempts).toBe(0);
    transport.setDown(undefined);
    expect((await sync.syncNow()).state).toBe('idle');
  });

  it('defers on 409 and 426, keeping the outbox', async () => {
    const clock = fakeClock();
    for (const server of [createFakeSyncServer({ schemaVersion: 0, minClientSchemaVersion: 0 }), createFakeSyncServer({ schemaVersion: 3, minClientSchemaVersion: 2 })]) {
      const store = memoryStore(clock);
      const sync = client(store, server.transport('user-a'), clock);
      const profile = await linkedProfile(store, sync);
      await playOneGame(store, profile.id, 5);
      expect(await sync.syncNow()).toMatchObject({ state: 'deferred', pending: 1 });
      expect((await store.listOutbox())[0].attempts).toBe(0);
    }
  });

  it('makes no request while signed out', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const transport = server.transport('user-a');
    const store = memoryStore(clock);
    const sync = client(store, transport, clock, { isSignedIn: () => false });
    const profile = await linkedProfile(store, sync);
    await playOneGame(store, profile.id, 5);
    expect(await sync.syncNow()).toMatchObject({ state: 'paused-signed-out', pending: 1 });
    expect(transport.calls).toEqual({ push: 0, pull: 0 });
  });

  it('reports a storage failure as an error status, never a rejection', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const store = memoryStore(clock);
    const broken: LocalStore = { ...store, getSyncMeta: () => Promise.reject(new Error('disk')) };
    const sync = client(broken, server.transport('user-a'), clock);
    await expect(sync.syncNow()).resolves.toMatchObject({ state: 'error', lastError: { kind: 'storage' } });
    const throwingTransport = { push: () => Promise.reject(new TypeError('boom')), pull: () => Promise.reject(new TypeError('boom')) };
    const sync2 = createSyncClient({ store, transport: throwingTransport, accountId: 'account-a', deviceId: 'd', clock: clock.now });
    await expect(sync2.syncNow()).resolves.toMatchObject({ state: 'error', lastError: { kind: 'server' } });
  });

  it('a throwing status listener changes nothing', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const store = memoryStore(clock);
    const sync = client(store, server.transport('user-a'), clock, { onStatus: () => { throw new Error('listener'); } });
    await expect(sync.syncNow()).resolves.toMatchObject({ state: 'idle' });
  });
});

describe('two devices on one account', () => {
  async function converge(makeStore: (clock: ReturnType<typeof fakeClock>) => LocalStore) {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const shuffle = (() => {
      let seed = 7;
      return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    })();
    const transportA = server.transport('user-a', { shuffle });
    const transportB = server.transport('user-a', { shuffle });
    const deviceA = makeStore(clock);
    const deviceB = makeStore(clock);
    const syncA = client(deviceA, transportA, clock, { deviceId: 'device-a' });
    const syncB = client(deviceB, transportB, clock, { deviceId: 'device-b' });

    // Device A plays offline first, then links its profile (uploads what it has).
    const profile = await deviceA.ensureDefaultProfile();
    await playOneGame(deviceA, profile.id, 30);
    await deviceA.unlockAchievement({ profileId: profile.id, gameId: 'solitaire', achievementId: 'first-win' }, { outbox: false });
    await syncA.linkProfile(profile.id);
    expect((await syncA.syncNow()).state).toBe('idle');

    // Device B has its own guest profile, never linked: it stays local.
    const guest = await deviceB.ensureDefaultProfile();
    await playOneGame(deviceB, guest.id, 999);
    expect((await syncB.syncNow()).state).toBe('idle');
    expect((await deviceB.getProfile(profile.id))?.name).toBe('Synced player');
    expect(await syncB.listLinkedProfiles()).toEqual([profile.id]);

    // Both play the shared profile; a later setting wins; A's push is overtaken by B's.
    clock.advance(1000);
    await playOneGame(deviceB, profile.id, 70);
    await deviceB.setSetting({ kind: 'game', profileId: profile.id, gameId: 'solitaire' }, 'drawCount', 1);
    await deviceB.unlockAchievement({ profileId: profile.id, gameId: 'solitaire', achievementId: 'high-score' });
    clock.advance(1000);
    await playOneGame(deviceA, profile.id, 10);
    await deviceA.setSetting({ kind: 'game', profileId: profile.id, gameId: 'solitaire' }, 'drawCount', 3);
    const held = transportA.holdNextPush();
    const runA = syncA.syncNow();
    expect((await syncB.syncNow()).state).toBe('idle');
    held.release();
    expect((await runA).state).toBe('idle');
    await syncB.syncNow();
    await syncA.syncNow();

    const view = async (store: LocalStore) => ({
      results: (await store.listResults(profile.id)).map((r) => r.id).sort(),
      achievements: (await store.listAchievements(profile.id)).map((a) => `${a.achievementId}@${a.unlockedAt}`).sort(),
      drawCount: await store.getSetting({ kind: 'game', profileId: profile.id, gameId: 'solitaire' }, 'drawCount'),
      stats: await stats(store, profile.id),
    });
    const a = await view(deviceA);
    const b = await view(deviceB);
    expect(a).toEqual(b);
    expect(a.results).toHaveLength(3);
    expect(a.stats).toEqual({ played: 3, won: 3, best: 70 });
    expect(a.drawCount).toBe(3);
    expect(a.achievements).toHaveLength(2);
    expect(server.counts('user-a').results).toBe(3);
    // B's guest profile never left the device.
    expect((await stats(deviceA, guest.id)).played).toBe(0);
    expect(await deviceA.getProfile(guest.id)).toBeUndefined();
    expect(await deviceA.listOutbox()).toEqual([]);
    expect(await deviceB.listOutbox({ profileId: profile.id })).toEqual([]);
  }

  it('converge to the same results, unlocks, settings and statistics (memory store)', () => converge(memoryStore));

  it('converge on the IndexedDB store too', () =>
    converge((clock) => createDexieStore({ name: `sync-${crypto.randomUUID()}`, now: clock.now })));

  it('pulls incrementally and reconciles from the start after a server reset', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const store = memoryStore(clock);
    const transport = server.transport('user-a');
    const sync = client(store, transport, clock, { pullLimit: 2 });
    const profile = await linkedProfile(store, sync);
    for (let i = 0; i < 5; i += 1) await playOneGame(store, profile.id, i + 1);
    await sync.syncNow();
    expect(await store.getSyncMeta(syncMetaKeys('account-a').pullSince)).toBe(5);
    const pullsBefore = transport.calls.pull;
    await sync.syncNow();
    expect(transport.calls.pull - pullsBefore).toBe(1); // nothing new: one empty page

    // The server's data is reset (or restored from an older backup); another device pushes one new result.
    server.resetAccount('user-a');
    const otherDevice = memoryStore(clock);
    const otherSync = client(otherDevice, server.transport('user-a'), clock, { deviceId: 'device-2' });
    await otherDevice.createProfile({ id: profile.id, name: 'Player 1' });
    await otherSync.linkProfile(profile.id, { uploadExisting: false });
    const { result } = await playOneGame(otherDevice, profile.id, 77);
    expect((await otherSync.syncNow()).state).toBe('idle');

    // This device's checkpoint (5) is above the server's revision (1): it reconciles from the start.
    expect((await sync.syncNow()).state).toBe('idle');
    expect((await store.listResults(profile.id)).map((r) => r.id)).toContain(result.id);
    expect(await store.getSyncMeta(syncMetaKeys('account-a').pullSince)).toBe(1);
    // Re-linking uploads this device's copies again; nothing is duplicated.
    await sync.linkProfile(profile.id);
    expect((await sync.syncNow()).state).toBe('idle');
    expect(server.counts('user-a').results).toBe(6);
  });
});

describe('account switching', () => {
  it('keeps each account to its own profiles, outbox and checkpoints', async () => {
    const clock = fakeClock();
    const server = createFakeSyncServer();
    const store = memoryStore(clock);
    const alpha = createSyncClient({ store, transport: server.transport('user-alpha'), accountId: 'alpha', deviceId: 'd', clock: clock.now });
    const beta = createSyncClient({ store, transport: server.transport('user-beta'), accountId: 'beta', deviceId: 'd', clock: clock.now });
    const p1 = await store.ensureDefaultProfile();
    const p2 = await store.createProfile({ name: 'Player B' });
    expect(await alpha.linkProfile(p1.id, { uploadExisting: false })).toEqual({ ok: true });
    expect(await beta.linkProfile(p2.id, { uploadExisting: false })).toEqual({ ok: true });
    expect(await beta.linkProfile(p1.id)).toEqual({ ok: false, reason: 'linked_to_other_account' });
    expect(await beta.linkProfile('no-such-profile')).toEqual({ ok: false, reason: 'no_profile' });

    await playOneGame(store, p1.id, 11);
    await playOneGame(store, p2.id, 22);
    // Beta signs in first: it sends only its own profile's entries.
    await beta.syncNow();
    expect(server.counts('user-beta').results).toBe(1);
    expect((await store.listOutbox()).map((e) => e.profileId)).toEqual([p1.id]);
    await alpha.syncNow();
    expect(server.counts('user-alpha').results).toBe(1);

    // Beta's server copy names alpha's profile (another device of beta used the same id): beta never writes into it.
    const forged = await store.listResults(p1.id);
    const remote = { ...forged[0], id: crypto.randomUUID(), sessionId: crypto.randomUUID(), score: 1 };
    server.push('user-beta', { clientSchemaVersion: 1, deviceId: 'z', ops: [{ opId: crypto.randomUUID(), profileKey: p1.id, entity: 'result', entityId: remote.id, payloadVersion: 1, payload: remote }] });
    await beta.syncNow();
    expect((await store.listResults(p1.id)).map((r) => r.score)).toEqual([11]);
    expect(await beta.listLinkedProfiles()).toEqual([p2.id]);

    // Checkpoints are per account.
    expect(await store.getSyncMeta(syncMetaKeys('alpha').pullSince)).toBe(1);
    expect(await store.getSyncMeta(syncMetaKeys('beta').pullSince)).toBe(2);

    // Unlinking frees the profile for another account; the local data stays.
    await alpha.unlinkProfile(p1.id);
    expect(await alpha.listLinkedProfiles()).toEqual([]);
    expect(await beta.linkProfile(p1.id)).toEqual({ ok: true });
    expect((await store.listResults(p1.id)).length).toBe(1);
  });
});
