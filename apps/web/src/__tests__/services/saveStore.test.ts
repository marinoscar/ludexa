// The SDK's ports over the real IndexedDB store (fake-indexeddb): the Tally
// test game runs through `createGameController` exactly as the play page runs it.
import 'fake-indexeddb/auto';

import { createGameController, RevisionConflictError, type StoredSave } from '@ludexa/game-sdk';
import { FakeClock, sequentialIds } from '@ludexa/game-sdk/testing';
import { tallyModule, type TallyState } from '@ludexa/game-test-game';
import { createDexieStore, StorageError, type DexieLocalStore } from '@ludexa/local-storage';

import { SAVE_ENVELOPE_VERSION } from '../../services/envelope';
import { createResilientSaveStore } from '../../services/resilientSaveStore';
import { createSaveStore, outcomeOf } from '../../services/saveStore';
import { loadSettingsPort } from '../../services/settingsPort';

let store: DexieLocalStore;
let profileId: string;
let n = 0;

beforeEach(async () => {
  store = createDexieStore({ name: `ludexa-web-test-${(n += 1)}` });
  profileId = (await store.ensureDefaultProfile()).id;
});
afterEach(async () => {
  await store.close();
});

function controller(clock = new FakeClock(), ids = sequentialIds('00000000-0000-4000-8000-00000000000')) {
  return createGameController({
    manifest: tallyModule.manifest,
    engine: tallyModule.engine,
    store: createSaveStore(store),
    profileId,
    mode: 'classic',
    options: {},
    clock,
    wallClock: clock,
    newSessionId: ids,
  });
}

/** Plays Tally to its end: take while it does not overshoot, else skip, else take. */
async function playToEnd(game: ReturnType<typeof controller>) {
  for (let i = 0; i < 18 && game.getSnapshot().status === 'playing'; i += 1) {
    const state = game.getState() as TallyState;
    const next = state.deck[0]!;
    const action = state.total + next <= state.target || state.skipsLeft === 0 ? 'take' : 'skip';
    await game.dispatch({ type: action });
  }
}

describe('the save store adapter (SDK controller + Tally + Dexie)', () => {
  it('creates, saves, resumes after a reload, finishes and records the result once', async () => {
    const clock = new FakeClock();
    const first = controller(clock);
    const started = await first.start({ seed: 7 });
    expect(started.resumed).toBe(false);

    // A new game is saved at once, in the envelope, as the active session.
    let { sessions } = await store.listActiveSessions(profileId, 'test-game');
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.revision).toBe(1);
    expect(sessions[0]!.state).toMatchObject({ envelope: SAVE_ENVELOPE_VERSION, meta: { gameVersion: tallyModule.manifest.version } });

    await first.dispatch({ type: 'skip' });
    clock.advance(1500);
    await first.dispatch({ type: 'take' });
    await first.flush();
    const before = first.getState() as TallyState;
    ({ sessions } = await store.listActiveSessions(profileId, 'test-game'));
    expect(sessions[0]!.revision).toBeGreaterThan(1);

    // "Reload": a new controller over the same database resumes the exact state.
    const second = controller(clock);
    const resumed = await second.start();
    expect(resumed).toEqual({ sessionId: started.sessionId, resumed: true, discardedInvalidSave: false });
    expect(second.getState()).toEqual(before);
    expect(second.getSnapshot().seed).toBe(7);
    expect(second.activeMs()).toBe(1500);

    await playToEnd(second);
    expect(second.getSnapshot().status).toBe('finished');

    const results = await store.listResults(profileId);
    expect(results).toHaveLength(1);
    const final = second.getState() as TallyState;
    expect(results[0]).toMatchObject({ sessionId: started.sessionId, gameId: 'test-game', mode: 'classic', seed: 7, outcome: final.status, moves: final.moves });
    ({ sessions } = await store.listActiveSessions(profileId, 'test-game'));
    expect(sessions).toEqual([]);

    // Finishing again (a retry) records nothing more.
    expect(await second.finish()).toEqual({ recorded: true });
    const port = createSaveStore(store);
    const replay = await port.recordResult({
      id: 'result:again',
      sessionId: started.sessionId,
      profileId,
      gameId: 'test-game',
      gameVersion: '0.1.0',
      mode: 'classic',
      seed: 7,
      result: { outcome: 'won' },
      activeMs: 1,
      finishedAt: 0,
    });
    expect(replay).toEqual({ recorded: false });
    expect(await store.listResults(profileId)).toHaveLength(1);

    // The next start deals a new game.
    const third = controller(clock, sequentialIds('10000000-0000-4000-8000-00000000000'));
    expect((await third.start()).resumed).toBe(false);
  });

  it('maps a stale revision to the SDK RevisionConflictError', async () => {
    const port = createSaveStore(store);
    const save: StoredSave = {
      id: 'aaaaaaaa-0000-4000-8000-000000000001',
      profileId,
      gameId: 'test-game',
      gameVersion: '0.1.0',
      saveSchemaVersion: 2,
      mode: 'classic',
      seed: 1,
      state: { any: 1 },
      revision: 0,
      status: 'active',
      activeMs: 0,
      startedAt: 1,
      updatedAt: 1,
    };
    expect((await port.save(save, 0)).revision).toBe(1);
    await expect(port.save(save, 0)).rejects.toBeInstanceOf(RevisionConflictError);
    expect((await port.save(save, 1)).revision).toBe(2);
    await expect(port.save(save, 1)).rejects.toMatchObject({ expected: 1, actual: 2 });
    // Without an expected revision it creates or saves, whichever applies.
    expect((await port.save(save)).revision).toBe(3);
  });

  it('keeps activeMs, gameVersion and startedAt in the envelope and loads them back', async () => {
    const port = createSaveStore(store);
    await port.save(
      { id: 'bbbbbbbb-0000-4000-8000-000000000001', profileId, gameId: 'test-game', gameVersion: '9.9.9', saveSchemaVersion: 2, mode: 'classic', seed: 3, state: { x: 1 }, revision: 0, status: 'active', activeMs: 4200, startedAt: 1234, updatedAt: 0 },
      0,
    );
    const loaded = await port.loadActive(profileId, 'test-game', 'classic');
    expect(loaded).toMatchObject({ state: { x: 1 }, gameVersion: '9.9.9', activeMs: 4200, startedAt: 1234, revision: 1, seed: 3 });
    expect(await port.loadActive(profileId, 'test-game', 'other-mode')).toBeNull();
  });

  it('maps outcomes', () => {
    expect(outcomeOf({ outcome: 'lost' })).toBe('lost');
    expect(outcomeOf({ outcome: 'abandoned' })).toBe('abandoned');
    expect(outcomeOf({ solved: true })).toBe('won');
  });
});

describe('the resilient save store', () => {
  it('keeps the game playing in memory when storage fails, and reports it once', async () => {
    const failing = createSaveStore(store);
    const broken = new StorageError('quota_exceeded', 'full');
    const flaky = {
      ...failing,
      save: vi.fn(async () => {
        throw broken;
      }),
    };
    const onDegraded = vi.fn();
    const resilient = createResilientSaveStore(flaky, onDegraded);
    const game = createGameController({ manifest: tallyModule.manifest, engine: tallyModule.engine, store: resilient, profileId, mode: 'classic', options: {} });
    await game.start({ seed: 5 });
    await playToEnd(game);
    expect(game.getSnapshot().status).toBe('finished');
    expect(onDegraded).toHaveBeenCalledTimes(1);
    expect(onDegraded).toHaveBeenCalledWith(broken);
    expect(resilient.degraded).toBe(true);
  });

  it('passes a revision conflict through (it is not a storage failure)', async () => {
    const conflict = new RevisionConflictError('s', 1, 2);
    const onDegraded = vi.fn();
    const resilient = createResilientSaveStore(
      { loadActive: async () => null, save: async () => Promise.reject(conflict), finish: async () => undefined, recordResult: async () => ({ recorded: true }) },
      onDegraded,
    );
    await expect(resilient.save({} as StoredSave, 1)).rejects.toBe(conflict);
    expect(onDegraded).not.toHaveBeenCalled();
  });
});

describe('the settings port', () => {
  it('reads game and shell settings synchronously after preload, and writes them to their scopes', async () => {
    await store.setSetting({ kind: 'game', profileId, gameId: 'test-game' }, 'speed', 'fast');
    await store.setSetting({ kind: 'profile', profileId }, 'ludexa.sound', false);
    const port = await loadSettingsPort(store, profileId, 'test-game');
    expect(port.get('game.test-game.speed')).toBe('fast');
    expect(port.get('ludexa.sound')).toBe(false);
    port.set('game.test-game.speed', 'slow');
    expect(port.get('game.test-game.speed')).toBe('slow');
    await port.flush();
    expect(await store.getSetting({ kind: 'game', profileId, gameId: 'test-game' }, 'speed')).toBe('slow');
  });
});
