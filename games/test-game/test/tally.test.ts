import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@ludexa/game-sdk';
import { InvalidStateError, assertThemeContrast, createGameController, createRng, resultIdFor } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import type { TallyAction, TallyResult, TallyState } from '../src';
import { SAVE_SCHEMA_VERSION, tallyEngine, tallyManifest, tallyModule } from '../src';

const PROFILE = 'profile-a';
/** Shared across controllers, as real UUIDs would be unique. */
const newSessionId = sequentialIds();

function controllerFor(store: InMemorySaveStore, clock = new FakeClock(), events: SessionEvent<TallyResult>[] = []) {
  return createGameController({
    manifest: tallyManifest,
    engine: tallyEngine,
    store,
    profileId: PROFILE,
    mode: 'classic',
    options: {},
    clock,
    wallClock: clock,
    newSessionId,
    onEvent: (e) => events.push(e),
  });
}

/** Play greedily to a win when the deal allows it: take when it fits, else skip. */
function plan(state: TallyState): TallyAction {
  const next = state.deck[0] ?? 0;
  return state.total + next <= state.target || state.skipsLeft === 0 ? { type: 'take' } : { type: 'skip' };
}

function replay(seed: number, actions: readonly TallyAction[]): TallyState {
  let state = tallyEngine.create({}, createRng(seed));
  for (const action of actions) {
    const out = tallyEngine.reduce(state, action);
    if ('error' in out) throw new Error(out.error);
    state = out.state;
  }
  return state;
}

describe('Tally rules', () => {
  it('deals 1 to 9 twice, shuffled by the seed', () => {
    const state = tallyEngine.create({}, createRng(3));
    expect([...state.deck].sort()).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9]);
    expect(state).toMatchObject({ target: 15, total: 0, skipsLeft: 3, status: 'playing' });
    expect(tallyEngine.validate(state)).toBe(true);
  });

  it('wins on the exact target, loses over it, refuses moves after the end', () => {
    const base: TallyState = { target: 5, deck: [2, 3, 9, ...Array(15).fill(1)], total: 0, taken: [], skipsLeft: 1, moves: 0, status: 'playing' };
    let s = base;
    for (const a of [{ type: 'take' }, { type: 'take' }] as const) {
      const out = tallyEngine.reduce(s, a);
      if ('error' in out) throw new Error(out.error);
      s = out.state;
    }
    expect(s.status).toBe('won');
    expect(tallyEngine.getResult(s)).toEqual({ outcome: 'won', total: 5, target: 5, moves: 2 });
    expect(tallyEngine.reduce(s, { type: 'take' })).toEqual({ error: 'game_over' });

    const over = tallyEngine.reduce({ ...base, total: 4, taken: [4] }, { type: 'take' });
    expect('state' in over && over.state.status).toBe('lost');
  });

  it('refuses a skip with none left, leaving the state unchanged', () => {
    const state = tallyEngine.create({ skips: 0 }, createRng(1));
    expect(tallyEngine.reduce(state, { type: 'skip' })).toEqual({ error: 'no_skips_left' });
    expect(tallyEngine.isFinished(state)).toBe(false);
    expect(tallyEngine.getResult(state)).toBeNull();
  });

  it('ships a theme that passes the brand contrast rule', () => {
    expect(() => assertThemeContrast(tallyManifest.theme)).not.toThrow();
  });

  it('loads its view lazily from the bundle', async () => {
    const view = await tallyModule.loadView();
    expect(typeof view.default).toBe('function');
  });
});

describe('determinism', () => {
  it('the same seed and actions give the same state', () => {
    const actions: TallyAction[] = [{ type: 'take' }, { type: 'skip' }, { type: 'take' }];
    expect(replay(1234, actions)).toEqual(replay(1234, actions));
    expect(replay(1234, [])).not.toEqual(replay(4321, []));
  });
});

describe('save codec', () => {
  it('round-trips through JSON', () => {
    const state = replay(77, [{ type: 'take' }]);
    const decoded = tallyEngine.deserialize(JSON.parse(JSON.stringify(tallyEngine.serialize(state))), SAVE_SCHEMA_VERSION);
    expect(decoded).toEqual(state);
  });

  it('refuses an invalid decoded or imported state', () => {
    const state = replay(77, [{ type: 'take' }]);
    const bad = [
      null,
      'state',
      { ...state, total: state.total + 1 }, // total does not match the taken numbers
      { ...state, deck: [...state.deck, 4] }, // a number out of nowhere
      { ...state, status: 'won' }, // a status the numbers do not support
      { ...state, deck: state.deck.map(() => 12) },
    ];
    for (const payload of bad) {
      expect(() => tallyEngine.deserialize(payload, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
    }
    expect(() => tallyEngine.deserialize(tallyEngine.serialize(state), SAVE_SCHEMA_VERSION + 1)).toThrow(InvalidStateError);
  });

  it('migrates a version 1 save (no skips) and validates the result', () => {
    const { skipsLeft: _skips, ...v1 } = replay(5, [{ type: 'take' }]);
    expect(tallyEngine.deserialize(v1, 1)).toMatchObject({ skipsLeft: 0, total: v1.total });
    expect(() => tallyEngine.deserialize({ ...v1, total: -1 }, 1)).toThrow(InvalidStateError);
  });
});

describe('Tally through the SDK, end to end', () => {
  it('create, act, save, reload, resume, finish, result recorded once', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();

    // Create and act.
    const first = controllerFor(store, clock);
    const started = await first.start({ seed: 2024 });
    expect(started.resumed).toBe(false);
    await first.dispatch(plan(first.getState()!));
    clock.advance(1_500);
    await first.dispatch(plan(first.getState()!));
    clock.advance(500);
    first.background(); // the app is closed here
    await first.flush();
    const savedState = first.getState();
    const savedRevision = first.getSnapshot().revision;
    expect(store.saves.get(started.sessionId)).toMatchObject({ revision: savedRevision, activeMs: 2_000, status: 'active' });

    // Reload: a new controller on the same store resumes the exact state and revision.
    const second = controllerFor(store, clock);
    const resumed = await second.start();
    expect(resumed).toEqual({ sessionId: started.sessionId, resumed: true, discardedInvalidSave: false });
    expect(second.getState()).toEqual(savedState);
    expect(second.getSnapshot()).toMatchObject({ revision: savedRevision, seed: 2024, activeMs: 2_000 });

    // Play to the end; subscribers see every accepted action.
    const statuses: string[] = [];
    const unsubscribe = second.subscribe((snap) => statuses.push(snap.status));
    while (second.getSnapshot().status === 'playing') {
      clock.advance(100);
      const out = await second.dispatch(plan(second.getState()!));
      expect(out.ok).toBe(true);
    }
    unsubscribe();
    expect(statuses.at(-1)).toBe('finished');
    expect(second.getSnapshot().status).toBe('finished');
    const result = second.getSnapshot().result!;
    expect(['won', 'lost']).toContain(result.outcome);

    // Recorded exactly once, under the session's deterministic id.
    expect(await second.finish()).toEqual({ recorded: true });
    expect([...store.results.keys()]).toEqual([resultIdFor(started.sessionId)]);
    expect(store.results.get(resultIdFor(started.sessionId))).toMatchObject({ result, profileId: PROFILE, gameId: 'test-game' });
    expect(store.saves.get(started.sessionId)?.status).toBe('finished');

    // Nothing active is left: the next start is a new game.
    const third = controllerFor(store, clock);
    expect((await third.start({ seed: 1 })).resumed).toBe(false);
  });

  it('recovers a session that ended before its result was closed, without a second record', async () => {
    const store = new InMemorySaveStore();
    const game = controllerFor(store);
    const { sessionId } = await game.start({ seed: 9 });
    while (game.getSnapshot().status === 'playing') await game.dispatch(plan(game.getState()!));
    expect(store.results.size).toBe(1);

    // Simulate a crash after the result was recorded but before the save was closed.
    const save = store.saves.get(sessionId)!;
    store.saves.set(sessionId, { ...save, status: 'active' });

    const events: SessionEvent<TallyResult>[] = [];
    const replayed = controllerFor(store, new FakeClock(), events);
    await replayed.start();
    expect(replayed.getSnapshot().status).toBe('finished');
    expect(events.find((e) => e.type === 'finished')).toMatchObject({ recorded: false });
    expect(store.results.size).toBe(1);
    expect(store.saves.get(sessionId)?.status).toBe('finished');
  });

  it('refuses a tampered save and starts a fresh game', async () => {
    const store = new InMemorySaveStore();
    const game = controllerFor(store);
    const { sessionId } = await game.start({ seed: 9 });
    const save = store.saves.get(sessionId)!;
    store.saves.set(sessionId, { ...save, state: { ...(save.state as object), total: 14 } });

    const next = controllerFor(store);
    const started = await next.start({ seed: 10 });
    expect(started.discardedInvalidSave).toBe(true);
    expect(started.sessionId).not.toBe(sessionId);
    expect(next.getState()).toEqual(tallyEngine.create({}, createRng(10)));
  });

  it('upgrades a version 1 save to the current schema on resume', async () => {
    const store = new InMemorySaveStore();
    const { skipsLeft: _s, ...v1 } = replay(8, [{ type: 'take' }]);
    await store.save({
      id: 'old',
      profileId: PROFILE,
      gameId: 'test-game',
      gameVersion: '0.0.1',
      saveSchemaVersion: 1,
      mode: 'classic',
      seed: 8,
      state: v1,
      revision: 0,
      status: 'active',
      activeMs: 10,
      startedAt: 0,
      updatedAt: 0,
    });
    const game = controllerFor(store);
    expect((await game.start()).resumed).toBe(true);
    expect(store.saves.get('old')).toMatchObject({ saveSchemaVersion: SAVE_SCHEMA_VERSION, revision: 2 });
  });
});
