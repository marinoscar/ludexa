import { InvalidStateError, createGameController, resultIdFor } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import {
  type SolitaireAction,
  type SolitaireGame,
  isWon,
  optionsForMode,
  serialize,
  solitaireEngine,
  solitaireManifest,
} from '../src';
import fixture from './fixtures/winning-game.json';

const actions = fixture.actions as SolitaireAction[];

function controller(store: InMemorySaveStore, clock: FakeClock, ids = sequentialIds()) {
  return createGameController({
    manifest: solitaireManifest,
    engine: solitaireEngine,
    store,
    profileId: 'player-a',
    mode: 'draw-1',
    options: optionsForMode('draw-1'),
    clock,
    wallClock: clock,
    newSessionId: ids,
  });
}

describe('Solitaire through the SDK session controller', () => {
  it('starts a seed, resumes the exact state mid-game, finishes the fixture win and records the result once', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    const ids = sequentialIds();

    const first = controller(store, clock, ids);
    const started = await first.start({ seed: fixture.seed });
    expect(started).toEqual({ sessionId: 'session-1', resumed: false, discardedInvalidSave: false });
    expect(first.getState()?.board.seed).toBe(fixture.seed); // the deal's seed is the session's seed

    const half = Math.floor(actions.length / 2);
    for (const action of actions.slice(0, half)) {
      clock.advance(1000);
      const r = await first.dispatch(action);
      expect(r.ok).toBe(true);
    }
    // An illegal action is refused through the controller too, and changes nothing.
    const before = first.getState();
    expect(await first.dispatch({ type: 'move', from: 'stock', to: 'T0' })).toEqual({ ok: false, error: 'bad-source' });
    expect(first.getState()).toBe(before);
    await first.flush();
    const midState = first.getState() as SolitaireGame;
    const midActive = first.activeMs();

    // A new controller (an app restart) resumes the exact state, seed and active time.
    const second = controller(store, clock, ids);
    const resumed = await second.start();
    expect(resumed).toEqual({ sessionId: 'session-1', resumed: true, discardedInvalidSave: false });
    expect(second.getState()).toEqual(midState);
    expect(serialize(second.getState() as SolitaireGame)).toEqual(serialize(midState));
    expect(second.getSnapshot().seed).toBe(fixture.seed);
    expect(second.activeMs()).toBe(midActive);

    for (const action of actions.slice(half)) {
      const r = await second.dispatch(action);
      expect(r.ok).toBe(true);
    }
    expect(isWon((second.getState() as SolitaireGame).board)).toBe(true);
    expect(second.getSnapshot().status).toBe('finished');

    // Recorded exactly once.
    expect(store.results.size).toBe(1);
    const record = store.results.get(resultIdFor('session-1'));
    expect(record).toMatchObject({ gameId: 'solitaire', mode: 'draw-1', seed: fixture.seed });
    expect(record?.result).toMatchObject({ won: true, cardsOnFoundations: 52, drawMode: 1, seed: fixture.seed });
    await second.finish(); // a second finish() records nothing new
    expect(store.results.size).toBe(1);
    expect(store.saves.get('session-1')?.status).toBe('finished');

    // No active save is left: the next start deals a new game.
    const third = controller(store, clock, ids);
    expect((await third.start({ seed: 42 })).resumed).toBe(false);
    expect(store.results.size).toBe(1);
  });

  it('sets aside a corrupt save and deals a new game instead of loading it', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const first = controller(store, clock, ids);
    await first.start({ seed: 3 });
    await first.dispatch({ type: 'draw' });
    await first.flush();
    const saved = store.saves.get('session-1')!;
    const broken = JSON.parse(JSON.stringify(saved.state));
    broken.board.tableau[6].pop(); // a lost card
    store.saves.set('session-1', { ...saved, state: broken });
    expect(() => solitaireEngine.deserialize(broken, 1)).toThrow(InvalidStateError);

    const events: string[] = [];
    const second = createGameController({
      manifest: solitaireManifest,
      engine: solitaireEngine,
      store,
      profileId: 'player-a',
      mode: 'draw-1',
      options: optionsForMode('draw-1'),
      clock,
      wallClock: clock,
      newSessionId: ids,
      onEvent: (e) => events.push(e.type),
    });
    const r = await second.start({ seed: 4 });
    expect(r).toEqual({ sessionId: 'session-2', resumed: false, discardedInvalidSave: true });
    expect(events).toContain('save-discarded');
    expect(store.saves.get('session-1')?.status).toBe('abandoned');
    expect(second.getState()?.board.seed).toBe(4);
  });

  it('reports each move record as an SDK game event', async () => {
    const r = solitaireEngine.reduce(solitaireEngine.create(optionsForMode('draw-3'), { state: () => 1 } as never), {
      type: 'draw',
    });
    if ('error' in r) throw new Error(r.error);
    expect(r.events).toEqual([
      { type: 'draw', payload: expect.objectContaining({ kind: 'draw', from: 'stock', to: 'waste', pass: 1 }) },
    ]);
    expect(solitaireEngine.getResult(r.state)).toBeNull();
    expect(solitaireEngine.isFinished(r.state)).toBe(false);
  });
});
