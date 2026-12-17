/**
 * The contract suite: every `LocalStore` implementation runs it unchanged.
 */
import { describe, expect, it } from 'vitest';
import {
  ConflictError,
  exportAll,
  importData,
  isStorageError,
  StorageError,
  type ExportDocument,
  type GameResult,
  type LocalStore,
  type Profile,
} from '../src/index.js';
import type { TableName } from '../src/core/backend.js';

export interface StoreHarness {
  readonly store: LocalStore;
  /** Makes the next `put` to `table` throw `error`. */
  failNextWrite(table: TableName, error: unknown): void;
  /** Writes a record straight into a table, bypassing the store (to simulate damage). */
  putRaw(table: TableName, record: Record<string, unknown>): Promise<void>;
  /** Reads a record straight from a table. */
  getRaw(table: TableName, key: string): Promise<unknown>;
  /** A second store over the same data (a reload or a second tab); the same store when the backend cannot. */
  reopen(): Promise<LocalStore>;
}

export type HarnessFactory = () => Promise<StoreHarness>;

async function expectStorageError(promise: Promise<unknown>, code: StorageError['code']): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    expect(isStorageError(error, code), `expected StorageError ${code}, got ${String(error)}`).toBe(true);
    return error as StorageError;
  }
  throw new Error(`expected StorageError ${code}, but the call succeeded`);
}

const quotaError = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');

async function seedSession(store: LocalStore, profileId: string, gameId = 'solitaire', state: unknown = { moves: [] }) {
  return store.createSession({ profileId, gameId, saveSchemaVersion: 1, mode: 'classic', seed: 42, state });
}

function withoutTime(doc: ExportDocument) {
  const { exportedAt: _e, ...rest } = doc;
  return rest;
}

export function runContractSuite(name: string, factory: HarnessFactory): void {
  describe(`LocalStore contract: ${name}`, () => {
    describe('profiles', () => {
      it('creates one default profile on first launch, idempotent under concurrent calls', async () => {
        const h = await factory();
        const other = await h.reopen();
        const results = await Promise.all([
          h.store.ensureDefaultProfile(),
          h.store.ensureDefaultProfile(),
          other.ensureDefaultProfile(),
          h.store.ensureDefaultProfile(),
          other.ensureDefaultProfile(),
        ]);
        const ids = new Set(results.map((p) => p.id));
        expect(ids.size).toBe(1);
        const profiles = await h.store.listProfiles();
        expect(profiles).toHaveLength(1);
        expect(profiles[0]).toMatchObject({ name: 'Player 1', isDefault: true });
        expect(profiles[0].id).toMatch(/^[0-9a-f-]{36}$/);
        expect(await h.store.ensureDefaultProfile()).toEqual(profiles[0]);
      });

      it('keeps exactly one default across create, set default and delete', async () => {
        const { store } = await factory();
        const a = await store.ensureDefaultProfile();
        const b = await store.createProfile({ name: 'Player B', avatar: 'fox' });
        expect(b.isDefault).toBe(false);
        await store.setDefaultProfile(b.id);
        expect((await store.listProfiles()).filter((p) => p.isDefault).map((p) => p.id)).toEqual([b.id]);
        const renamed = await store.updateProfile(b.id, { name: 'Player C', avatar: null });
        expect(renamed.name).toBe('Player C');
        expect(renamed.avatar).toBeUndefined();
        await store.deleteProfile(b.id);
        expect(await store.listProfiles()).toEqual([{ ...a, isDefault: true }]);
        await expectStorageError(store.updateProfile(b.id, { name: 'x' }), 'not_found');
      });

      it('deleting a profile deletes its data and its outbox entries in one go', async () => {
        const { store } = await factory();
        const a = await store.ensureDefaultProfile();
        const b = await store.createProfile({ name: 'Player B' });
        const session = await seedSession(store, b.id);
        await store.recordResult({ profileId: b.id, gameId: 'solitaire', sessionId: session.id, mode: 'classic', seed: 42, outcome: 'won' });
        await store.setSetting({ kind: 'profile', profileId: b.id }, 'sound', false);
        await store.deleteProfile(b.id);
        expect(await store.listOutbox()).toEqual([]);
        expect((await store.listSessions(b.id)).sessions).toEqual([]);
        expect(await store.getSetting({ kind: 'profile', profileId: b.id }, 'sound')).toBeUndefined();
        expect((await store.listProfiles()).map((p) => p.id)).toEqual([a.id]);
      });
    });

    describe('sessions', () => {
      it('saves with an increasing revision and refuses a stale revision with a ConflictError', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const s = await seedSession(store, p.id);
        expect(s).toMatchObject({ revision: 1, status: 'active', state: { moves: [] } });
        const s2 = await store.saveSession(p.id, s.id, { state: { moves: [1] }, expectedRevision: 1 });
        expect(s2.revision).toBe(2);
        const stale = store.saveSession(p.id, s.id, { state: { moves: [9] }, expectedRevision: 1 });
        const error = await expectStorageError(stale, 'conflict');
        expect(error).toBeInstanceOf(ConflictError);
        expect((error as ConflictError).currentRevision).toBe(2);
        expect((await store.getSession(p.id, s.id))?.state).toEqual({ moves: [1] });
        const s3 = await store.saveSession(p.id, s.id, { state: { moves: [1, 2] } });
        expect(s3.revision).toBe(3);
      });

      it('a save can move the session to a new save format version (a migrated save), and only when asked', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const s = await seedSession(store, p.id);
        const v = s.saveSchemaVersion;
        const kept = await store.saveSession(p.id, s.id, { state: { moves: [1] } });
        expect(kept.saveSchemaVersion).toBe(v);
        const moved = await store.saveSession(p.id, s.id, { state: { moves: [1] }, saveSchemaVersion: v + 2 });
        expect(moved.saveSchemaVersion).toBe(v + 2);
        expect((await store.getSession(p.id, s.id))?.saveSchemaVersion).toBe(v + 2);
        expect((await store.listActiveSessions(p.id)).sessions[0].saveSchemaVersion).toBe(v + 2);
        expect(() => store.saveSession(p.id, s.id, { state: {}, saveSchemaVersion: 1.5 })).toThrow(TypeError);
        expect((await store.getSession(p.id, s.id))?.revision).toBe(3);
      });

      it('lists active sessions newest first, by game, and stops offering finished ones', async () => {
        let tick = 0;
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const s1 = await seedSession(store, p.id, 'solitaire');
        const s2 = await seedSession(store, p.id, 'minesweeper');
        await new Promise((r) => setTimeout(r, 5));
        await store.saveSession(p.id, s1.id, { state: { tick: ++tick } });
        let list = await store.listActiveSessions(p.id);
        expect(list.sessions.map((s) => s.id)).toEqual([s1.id, s2.id]);
        list = await store.listActiveSessions(p.id, 'minesweeper');
        expect(list.sessions.map((s) => s.id)).toEqual([s2.id]);
        await store.saveSession(p.id, s2.id, { state: {}, status: 'abandoned' });
        expect((await store.listActiveSessions(p.id)).sessions.map((s) => s.id)).toEqual([s1.id]);
        await expectStorageError(store.saveSession(p.id, s2.id, { state: {} }), 'conflict');
      });

      it('refuses a state that is not JSON', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        await expect(seedSession(store, p.id, 'g', { n: 1n })).rejects.toThrow(TypeError);
        expect((await store.listSessions(p.id)).sessions).toEqual([]);
      });
    });

    describe('results', () => {
      it('never records a result twice after a crash, a retry or a replay', async () => {
        const h = await factory();
        const { store } = h;
        const p = await store.ensureDefaultProfile();
        const s = await seedSession(store, p.id);
        const input = { profileId: p.id, gameId: 'solitaire', sessionId: s.id, mode: 'classic', seed: 42, outcome: 'won' as const, score: 120 };

        const first = await store.recordResult(input);
        expect(first.created).toBe(true);
        // A retry that did not keep the id (a new id is generated): the session already has a result.
        const retry = await store.recordResult(input);
        expect(retry).toEqual({ result: first.result, created: false });
        // A replay with the same result id and a different session id still returns the original.
        const replay = await store.recordResult({ ...input, id: first.result.id, sessionId: crypto.randomUUID() });
        expect(replay).toEqual({ result: first.result, created: false });
        // After a crash and reload.
        const reloaded = await h.reopen();
        const afterCrash = await reloaded.recordResult({ ...input, id: crypto.randomUUID(), score: 999 });
        expect(afterCrash).toEqual({ result: first.result, created: false });
        // Concurrent duplicates.
        const s2 = await seedSession(store, p.id);
        const racing = await Promise.all([1, 2, 3].map(() => store.recordResult({ ...input, sessionId: s2.id })));
        expect(racing.filter((r) => r.created)).toHaveLength(1);

        expect(await store.listResults(p.id)).toHaveLength(2);
        expect((await store.listOutbox()).filter((e) => e.entity === 'result')).toHaveLength(2);
        expect((await store.getSession(p.id, s.id))?.status).toBe('finished');
        expect(await store.getResultForSession(p.id, s.id)).toEqual(first.result);
      });

      it('an abandoned outcome closes the session as abandoned', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const s = await seedSession(store, p.id);
        await store.recordResult({ profileId: p.id, gameId: 'solitaire', sessionId: s.id, mode: 'classic', seed: 42, outcome: 'abandoned' });
        expect((await store.getSession(p.id, s.id))?.status).toBe('abandoned');
      });
    });

    describe('achievements', () => {
      it('unlocks once per profile, game and achievement', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const unlock = { profileId: p.id, gameId: 'solitaire', achievementId: 'first-win' };
        const [a, b] = await Promise.all([store.unlockAchievement(unlock), store.unlockAchievement(unlock)]);
        expect([a.created, b.created].sort()).toEqual([false, true]);
        expect(a.unlock).toEqual(b.unlock);
        await store.unlockAchievement({ ...unlock, gameId: 'minesweeper' });
        expect(await store.listAchievements(p.id)).toHaveLength(2);
        expect(await store.listAchievements(p.id, 'solitaire')).toHaveLength(1);
        expect((await store.listOutbox()).filter((e) => e.entity === 'achievement')).toHaveLength(2);
      });
    });

    describe('settings', () => {
      it('keeps global, profile and game scopes apart and keeps a stable id', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const global = { kind: 'global' } as const;
        const profile = { kind: 'profile', profileId: p.id } as const;
        const game = { kind: 'game', profileId: p.id, gameId: 'solitaire' } as const;
        await store.setSetting(global, 'sound', true);
        const first = await store.setSetting(profile, 'sound', false);
        await store.setSetting(game, 'sound', { volume: 0.5 });
        expect(await store.getSetting(global, 'sound')).toBe(true);
        expect(await store.getSetting(profile, 'sound')).toBe(false);
        expect(await store.getSetting(game, 'sound')).toEqual({ volume: 0.5 });
        const second = await store.setSetting(profile, 'sound', true);
        expect(second.id).toBe(first.id);
        expect(await store.listSettings(profile)).toEqual([second]);
        // Global settings belong to the device and are never synced.
        const outbox = await store.listOutbox();
        expect(outbox.map((e) => e.entity)).toEqual(['setting', 'setting', 'setting']);
        await store.setSetting(game, 'hints', 1, { outbox: false });
        expect(await store.listOutbox()).toHaveLength(3);
        await store.deleteSetting(game, 'sound');
        expect(await store.getSetting(game, 'sound')).toBeUndefined();
        const last = (await store.listOutbox()).at(-1);
        expect(last?.payload).toMatchObject({ deleted: true, key: 'sound' });
        await expectStorageError(store.setSetting({ kind: 'profile', profileId: 'nope' }, 'k', 1), 'not_found');
      });
    });

    describe('profile isolation', () => {
      it('profile A never sees profile B sessions, results, achievements, settings or outbox', async () => {
        const { store } = await factory();
        const a = await store.ensureDefaultProfile();
        const b = await store.createProfile({ name: 'Player B' });
        const bs = await seedSession(store, b.id);
        const { result } = await store.recordResult({ profileId: b.id, gameId: 'solitaire', sessionId: bs.id, mode: 'classic', seed: 1, outcome: 'won' });
        const bs2 = await seedSession(store, b.id, 'minesweeper');
        await store.unlockAchievement({ profileId: b.id, gameId: 'solitaire', achievementId: 'first-win' });
        await store.setSetting({ kind: 'profile', profileId: b.id }, 'theme', 'dark');
        await store.setSetting({ kind: 'game', profileId: b.id, gameId: 'solitaire' }, 'draw', 3);

        expect(await store.getSession(a.id, bs2.id)).toBeUndefined();
        expect(await store.listSessions(a.id)).toEqual({ sessions: [], corrupt: [] });
        expect(await store.listActiveSessions(a.id)).toEqual({ sessions: [], corrupt: [] });
        expect(await store.listResults(a.id)).toEqual([]);
        expect(await store.getResult(a.id, result.id)).toBeUndefined();
        expect(await store.getResultForSession(a.id, bs.id)).toBeUndefined();
        expect(await store.listAchievements(a.id)).toEqual([]);
        expect(await store.getSetting({ kind: 'profile', profileId: a.id }, 'theme')).toBeUndefined();
        expect(await store.getSetting({ kind: 'game', profileId: a.id, gameId: 'solitaire' }, 'draw')).toBeUndefined();
        expect(await store.listOutbox({ profileId: a.id })).toEqual([]);
        await expectStorageError(store.saveSession(a.id, bs2.id, { state: {} }), 'not_found');
        await expectStorageError(store.quarantineSession(a.id, bs2.id, 'x'), 'not_found');
        // A cannot record a result against B's session.
        await expectStorageError(
          store.recordResult({ profileId: a.id, gameId: 'minesweeper', sessionId: bs2.id, mode: 'classic', seed: 1, outcome: 'won' }),
          'not_found',
        );
        // B still sees all of it.
        expect((await store.listSessions(b.id)).sessions).toHaveLength(2);
        expect(await store.listResults(b.id)).toHaveLength(1);
        expect(await store.listOutbox({ profileId: b.id })).toHaveLength(4);
      });
    });

    describe('transactions and the outbox', () => {
      it('writes a result and its outbox entry together, or neither', async () => {
        const h = await factory();
        const { store } = h;
        const p = await store.ensureDefaultProfile();
        const s = await seedSession(store, p.id);
        const input = { profileId: p.id, gameId: 'solitaire', sessionId: s.id, mode: 'classic', seed: 42, outcome: 'won' as const };
        h.failNextWrite('outbox', new Error('crash mid-transaction'));
        await expect(store.recordResult(input)).rejects.toThrow('crash mid-transaction');
        expect(await store.listResults(p.id)).toEqual([]);
        expect(await store.listOutbox()).toEqual([]);
        expect((await store.getSession(p.id, s.id))?.status).toBe('active');
        // Recovery: the retry succeeds once.
        const retry = await store.recordResult(input);
        expect(retry.created).toBe(true);
        expect(await store.listOutbox()).toHaveLength(1);
        expect((await store.listOutbox())[0]).toMatchObject({ entity: 'result', entityId: retry.result.id, attempts: 0, profileId: p.id });
      });

      it('writes an achievement or a setting and its outbox entry together, or neither', async () => {
        const h = await factory();
        const { store } = h;
        const p = await store.ensureDefaultProfile();
        h.failNextWrite('outbox', new Error('boom'));
        await expect(store.unlockAchievement({ profileId: p.id, gameId: 'g', achievementId: 'a' })).rejects.toThrow('boom');
        expect(await store.listAchievements(p.id)).toEqual([]);
        h.failNextWrite('outbox', new Error('boom'));
        await expect(store.setSetting({ kind: 'profile', profileId: p.id }, 'k', 1)).rejects.toThrow('boom');
        expect(await store.getSetting({ kind: 'profile', profileId: p.id }, 'k')).toBeUndefined();
        expect(await store.listOutbox()).toEqual([]);
      });

      it('lists, bumps and acknowledges outbox entries', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        await store.unlockAchievement({ profileId: p.id, gameId: 'g', achievementId: 'a' });
        await store.unlockAchievement({ profileId: p.id, gameId: 'g', achievementId: 'b' });
        const [e1, e2] = await store.listOutbox();
        const bumped = await store.bumpOutboxAttempt(e1.opId, '2999-01-01T00:00:00.000Z');
        expect(bumped).toMatchObject({ attempts: 1, nextAttemptAt: '2999-01-01T00:00:00.000Z' });
        expect((await store.listOutbox({ dueAt: new Date().toISOString() })).map((e) => e.opId)).toEqual([e2.opId]);
        expect(await store.listOutbox({ limit: 1 })).toHaveLength(1);
        expect(await store.ackOutbox([e1.opId, e1.opId, 'missing'])).toBe(1);
        expect(await store.bumpOutboxAttempt(e1.opId)).toBeUndefined();
        expect((await store.listOutbox()).map((e) => e.opId)).toEqual([e2.opId]);
        await store.setSyncMeta('cursor', { at: 7 });
        expect(await store.getSyncMeta('cursor')).toEqual({ at: 7 });
        expect(await store.getSyncMeta('none')).toBeUndefined();
      });
    });

    describe('failures lose nothing', () => {
      it('a quota error is reported as quota_exceeded and the stored save is intact', async () => {
        const h = await factory();
        const { store } = h;
        const p = await store.ensureDefaultProfile();
        const s = await seedSession(store, p.id, 'solitaire', { moves: [1, 2] });
        h.failNextWrite('sessions', quotaError());
        const error = await expectStorageError(store.saveSession(p.id, s.id, { state: { moves: [1, 2, 3] } }), 'quota_exceeded');
        expect(error.message).toMatch(/storage space/);
        const kept = await store.getSession(p.id, s.id);
        expect(kept).toMatchObject({ revision: 1, state: { moves: [1, 2] } });

        h.failNextWrite('results', quotaError());
        await expectStorageError(
          store.recordResult({ profileId: p.id, gameId: 'solitaire', sessionId: s.id, mode: 'classic', seed: 42, outcome: 'won' }),
          'quota_exceeded',
        );
        expect((await store.getSession(p.id, s.id))?.status).toBe('active');
        expect(await store.listOutbox()).toEqual([]);
        // Recovery once space is back.
        expect((await store.saveSession(p.id, s.id, { state: { moves: [1, 2, 3] } })).revision).toBe(2);
      });

      it('a corrupt save is reported with its id, kept, and can be quarantined', async () => {
        const h = await factory();
        const { store } = h;
        const p = await store.ensureDefaultProfile();
        const good = await seedSession(store, p.id);
        const id = crypto.randomUUID();
        const at = new Date().toISOString();
        const damaged = {
          id,
          profileId: p.id,
          gameId: 'solitaire',
          saveSchemaVersion: 1,
          mode: 'classic',
          seed: 1,
          stateJson: '{"moves": [1, 2',
          revision: 3,
          status: 'active',
          createdAt: at,
          updatedAt: at,
        };
        await h.putRaw('sessions', damaged);

        const error = await expectStorageError(store.getSession(p.id, id), 'corrupt_record');
        expect(error.recordId).toBe(id);
        expect(error.reason).toBe('state_unreadable');
        const list = await store.listActiveSessions(p.id);
        expect(list.sessions.map((s) => s.id)).toEqual([good.id]);
        expect(list.corrupt).toEqual([{ id, gameId: 'solitaire', reason: 'state_unreadable' }]);
        await expectStorageError(store.saveSession(p.id, id, { state: {} }), 'corrupt_record');
        expect(await h.getRaw('sessions', id)).toEqual(damaged);

        await store.quarantineSession(p.id, id, 'unreadable save');
        expect(await h.getRaw('sessions', id)).toMatchObject({ ...damaged, status: 'corrupt', quarantineReason: 'unreadable save', updatedAt: expect.any(String) });
        expect((await store.listActiveSessions(p.id)).corrupt).toEqual([]);
        expect((await store.listSessions(p.id, { status: 'corrupt' })).corrupt.map((c) => c.id)).toEqual([id]);
      });

      it('a save failing the game validator is reported as corrupt_record and kept', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const s = await seedSession(store, p.id, 'solitaire', { cards: 'not-an-array' });
        const validate = (state: unknown) => Array.isArray((state as { cards?: unknown }).cards);
        const error = await expectStorageError(store.getSession(p.id, s.id, { validate }), 'corrupt_record');
        expect(error.reason).toBe('state_invalid');
        expect(await store.listActiveSessions(p.id)).toMatchObject({ sessions: [s] });
        expect((await store.listSessions(p.id, { validate })).corrupt).toEqual([{ id: s.id, gameId: 'solitaire', reason: 'state_invalid' }]);
        const throwing = () => {
          throw new Error('bad');
        };
        await expectStorageError(store.getSession(p.id, s.id, { validate: throwing }), 'corrupt_record');
        await store.quarantineSession(p.id, s.id, 'validator');
        expect((await store.listSessions(p.id, { status: 'corrupt' })).sessions[0]).toMatchObject({ id: s.id, status: 'corrupt', state: s.state });
      });

      it('a record with a broken shape is reported, not thrown away', async () => {
        const h = await factory();
        const p = await h.store.ensureDefaultProfile();
        await h.putRaw('sessions', { id: 'broken-1', profileId: p.id, gameId: 'g', status: 'active' });
        const list = await h.store.listSessions(p.id);
        expect(list.corrupt).toEqual([{ id: 'broken-1', gameId: 'g', reason: 'record_shape' }]);
        await expectStorageError(h.store.getSession(p.id, 'broken-1'), 'corrupt_record');
        await h.store.quarantineSession(p.id, 'broken-1', 'shape');
        expect(await h.getRaw('sessions', 'broken-1')).toMatchObject({ id: 'broken-1', status: 'corrupt' });
      });
    });

    describe('applying pulled records (cloud sync)', () => {
      const remoteResult = (profileId: string, over: Partial<GameResult> = {}): GameResult => ({
        id: crypto.randomUUID(),
        profileId,
        gameId: 'solitaire',
        sessionId: crypto.randomUUID(),
        mode: 'klondike',
        seed: 3,
        outcome: 'won',
        score: 50,
        data: { cards: 52 },
        finishedAt: '2026-12-01T10:00:00.000Z',
        ...over,
      });

      it('inserts results with no session and no outbox entry, idempotently', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const r = remoteResult(p.id);
        expect(await store.applyRemote({ results: [r] })).toMatchObject({ results: 1, skipped: 0 });
        expect(await store.applyRemote({ results: [r, { ...r, id: crypto.randomUUID() }] })).toMatchObject({ results: 0, skipped: 2 });
        expect(await store.listResults(p.id)).toEqual([r]);
        expect(await store.listOutbox()).toEqual([]);
      });

      it('creates a missing profile once and skips records of profiles it does not have', async () => {
        const { store } = await factory();
        const own = await store.ensureDefaultProfile();
        const id = crypto.randomUUID();
        const summary = await store.applyRemote({ profiles: [{ id, name: 'Player B' }], results: [remoteResult(id), remoteResult(crypto.randomUUID())] });
        expect(summary).toMatchObject({ profiles: 1, results: 1, skipped: 1 });
        expect((await store.getProfile(id))?.isDefault).toBe(false);
        expect((await store.getProfile(own.id))?.isDefault).toBe(true);
        await store.applyRemote({ profiles: [{ id, name: 'Renamed' }] });
        expect((await store.getProfile(id))?.name).toBe('Player B');
      });

      it('merges achievement unlocks as a set, keeping the earliest unlock', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const { unlock } = await store.unlockAchievement({ profileId: p.id, gameId: 'solitaire', achievementId: 'first', unlockedAt: '2026-12-05T00:00:00.000Z' }, { outbox: false });
        const earlier = { ...unlock, id: crypto.randomUUID(), unlockedAt: '2026-12-01T00:00:00.000Z' };
        const other = { ...unlock, id: crypto.randomUUID(), achievementId: 'second' };
        expect(await store.applyRemote({ achievements: [earlier, other] })).toMatchObject({ achievements: 2 });
        expect(await store.applyRemote({ achievements: [earlier, other, { ...unlock, unlockedAt: '2026-12-09T00:00:00.000Z' }] })).toMatchObject({ achievements: 0, skipped: 3 });
        const list = await store.listAchievements(p.id);
        expect(list.map((a) => [a.achievementId, a.unlockedAt])).toEqual([
          ['first', '2026-12-01T00:00:00.000Z'],
          ['second', '2026-12-05T00:00:00.000Z'],
        ]);
        expect(list.find((a) => a.achievementId === 'first')?.id).toBe(unlock.id);
        expect(await store.listOutbox()).toEqual([]);
      });

      it('applies a setting per key when it is at least as new, and applies tombstones', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const scope = { kind: 'game', profileId: p.id, gameId: 'solitaire' } as const;
        await store.setSetting(scope, 'drawCount', 3, { outbox: false });
        const at = (await store.listSettings(scope))[0].updatedAt;
        const later = new Date(Date.parse(at) + 1000).toISOString();
        const earlier = new Date(Date.parse(at) - 1000).toISOString();
        expect(await store.applyRemote({ settings: [{ scope, key: 'drawCount', value: 1, updatedAt: earlier, deleted: false }] })).toMatchObject({ settings: 0, skipped: 1 });
        expect(await store.getSetting(scope, 'drawCount')).toBe(3);
        await store.applyRemote({ settings: [{ scope, key: 'drawCount', value: 1, updatedAt: later, deleted: false }, { scope, key: 'sound', value: false, updatedAt: later, deleted: false }] });
        expect(await store.getSetting(scope, 'drawCount')).toBe(1);
        expect(await store.getSetting(scope, 'sound')).toBe(false);
        expect(await store.applyRemote({ settings: [{ scope, key: 'sound', value: false, updatedAt: later, deleted: false }] })).toMatchObject({ settings: 0, skipped: 1 });
        await store.applyRemote({ settings: [{ scope, key: 'sound', value: null, updatedAt: new Date(Date.parse(later) + 1000).toISOString(), deleted: true }] });
        expect(await store.getSetting(scope, 'sound')).toBeUndefined();
        expect(await store.applyRemote({ settings: [{ scope: { kind: 'global' } as never, key: 'x', value: 1, updatedAt: later, deleted: false }] })).toMatchObject({ skipped: 1 });
        expect(await store.getSetting({ kind: 'global' }, 'x')).toBeUndefined();
        expect(await store.listOutbox()).toEqual([]);
      });

      it('keeps a queued local deletion that is newer than a pulled value', async () => {
        const { store } = await factory();
        const p = await store.ensureDefaultProfile();
        const scope = { kind: 'profile', profileId: p.id } as const;
        await store.setSetting(scope, 'theme', 'dark', { outbox: false });
        await store.deleteSetting(scope, 'theme');
        const [tombstone] = await store.listOutbox();
        const deletedAt = (tombstone.payload as { updatedAt: string }).updatedAt;
        const older = new Date(Date.parse(deletedAt) - 1000).toISOString();
        expect(await store.applyRemote({ settings: [{ scope, key: 'theme', value: 'light', updatedAt: older, deleted: false }] })).toMatchObject({ skipped: 1 });
        expect(await store.getSetting(scope, 'theme')).toBeUndefined();
      });
    });

    describe('export and import', () => {
      async function populate(store: LocalStore): Promise<{ a: Profile; b: Profile }> {
        const a = await store.ensureDefaultProfile();
        const b = await store.createProfile({ name: 'Player B', avatar: 'owl' });
        const s1 = await seedSession(store, a.id, 'solitaire', { pile: [1, 2, 3] });
        await store.saveSession(a.id, s1.id, { state: { pile: [1, 2] } });
        const s2 = await seedSession(store, a.id, 'minesweeper', { grid: [[0, 1]] });
        await store.recordResult({ profileId: a.id, gameId: 'minesweeper', sessionId: s2.id, mode: 'easy', seed: 7, outcome: 'lost', moves: 4, activeTimeMs: 1500, data: { mines: 10 } });
        const s3 = await seedSession(store, b.id, 'solitaire', { pile: [] });
        await store.recordResult({ profileId: b.id, gameId: 'solitaire', sessionId: s3.id, mode: 'classic', seed: 9, outcome: 'won', score: 50 });
        await store.unlockAchievement({ profileId: a.id, gameId: 'minesweeper', achievementId: 'first-game' });
        await store.unlockAchievement({ profileId: b.id, gameId: 'solitaire', achievementId: 'first-win' });
        await store.setSetting({ kind: 'global' }, 'language', 'en');
        await store.setSetting({ kind: 'profile', profileId: a.id }, 'theme', 'dark');
        await store.setSetting({ kind: 'game', profileId: b.id, gameId: 'solitaire' }, 'draw', 3);
        return { a, b };
      }

      it('export then import into an empty store reproduces the data; a second import adds nothing', async () => {
        const source = await factory();
        const { a } = await populate(source.store);
        // A damaged save travels too, as its stored text.
        const at = new Date().toISOString();
        await source.putRaw('sessions', {
          id: 'damaged-1', profileId: a.id, gameId: 'solitaire', saveSchemaVersion: 1, mode: 'classic', seed: 1,
          stateJson: '{oops', revision: 1, status: 'active', createdAt: at, updatedAt: at,
        });
        const doc = await exportAll(source.store);
        expect(doc).toMatchObject({ format: 'ludexa-export', version: 1 });
        expect(doc.sessions.find((s) => s.id === 'damaged-1')).toMatchObject({ rawState: '{oops' });

        const target = await factory();
        const file = JSON.stringify(doc);
        const first = await importData(target.store, file, { mode: 'merge' });
        expect(first).toMatchObject({ profiles: 2, sessions: 4, results: 2, achievements: 2, settings: 3, skipped: 0 });
        expect(withoutTime(await exportAll(target.store))).toEqual(withoutTime(doc));
        const outboxAfterFirst = await target.store.listOutbox();

        const second = await importData(target.store, JSON.parse(file), { mode: 'merge' });
        expect(second).toEqual({ profiles: 0, sessions: 0, results: 0, achievements: 0, settings: 0, skipped: 13 });
        expect(withoutTime(await exportAll(target.store))).toEqual(withoutTime(doc));
        expect(await target.store.listOutbox()).toEqual(outboxAfterFirst);
        expect((await target.store.listProfiles()).filter((p) => p.isDefault)).toHaveLength(1);
        await expectStorageError(target.store.getSession(a.id, 'damaged-1'), 'corrupt_record');
      });

      it('merge into a store with its own default profile keeps one default and dedupes results by session', async () => {
        const source = await factory();
        const { b } = await populate(source.store);
        const doc = await exportAll(source.store, { profileIds: [b.id] });
        expect(doc.profiles.map((p) => p.id)).toEqual([b.id]);
        expect(doc.settings.every((s) => s.scope.kind !== 'global')).toBe(true);

        const target = await factory();
        const local = await target.store.ensureDefaultProfile();
        await importData(target.store, doc, { mode: 'merge' });
        const profiles = await target.store.listProfiles();
        expect(profiles.filter((p) => p.isDefault).map((p) => p.id)).toEqual([local.id]);
        // A different result id for a session that already has one is skipped.
        const altered = structuredClone(doc);
        altered.results[0] = { ...altered.results[0], id: crypto.randomUUID(), score: 1 };
        const summary = await importData(target.store, altered, { mode: 'merge' });
        expect(summary.results).toBe(0);
        expect(await target.store.listResults(b.id)).toEqual(doc.results);
      });

      it('merge keeps the newer copy of a session; replace clears the imported profiles first', async () => {
        const source = await factory();
        const { a, b } = await populate(source.store);
        const doc = await exportAll(source.store, { profileIds: [a.id] });

        const target = await factory();
        await importData(target.store, doc, { mode: 'merge' });
        const solitaire = doc.sessions.find((s) => s.gameId === 'solitaire')!;
        const newer = await target.store.saveSession(a.id, solitaire.id, { state: { pile: [] } });
        const extra = await seedSession(target.store, a.id, 'sudoku');
        const other = await target.store.createProfile({ name: 'Player Z' });
        await seedSession(target.store, other.id, 'sudoku');

        await importData(target.store, doc, { mode: 'merge' });
        expect((await target.store.getSession(a.id, solitaire.id))?.revision).toBe(newer.revision);
        expect(await target.store.getSession(a.id, extra.id)).toBeDefined();

        const replaced = await importData(target.store, doc, { mode: 'replace' });
        expect(replaced.sessions).toBe(2);
        expect(await target.store.getSession(a.id, extra.id)).toBeUndefined();
        expect((await target.store.getSession(a.id, solitaire.id))?.state).toEqual({ pile: [1, 2] });
        expect((await target.store.listSessions(other.id)).sessions).toHaveLength(1);
        expect(withoutTime(await exportAll(target.store, { profileIds: [a.id] }))).toEqual(withoutTime(doc));
        expect(await target.store.getProfile(b.id)).toBeUndefined();
      });

      it('refuses an invalid document with invalid_import and writes nothing', async () => {
        const source = await factory();
        const { a } = await populate(source.store);
        const doc = await exportAll(source.store);
        const target = await factory();
        const bad: unknown[] = [
          'not json',
          null,
          { ...doc, format: 'other' },
          { ...doc, version: 2 },
          { ...doc, results: [...doc.results, { ...doc.results[0], id: crypto.randomUUID() }] },
          { ...doc, profiles: doc.profiles.filter((p) => p.id !== a.id) },
          { ...doc, sessions: [{ ...doc.sessions[0], revision: 0 }] },
        ];
        for (const input of bad) await expectStorageError(importData(target.store, input, { mode: 'replace' }), 'invalid_import');
        expect(await target.store.listProfiles()).toEqual([]);
        expect(await target.store.listOutbox()).toEqual([]);
      });
    });
  });
}
