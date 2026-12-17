import { type GameController, createGameController, resultIdFor } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import {
  type SolitaireGame,
  type SolitaireGameAction,
  type SolitaireResult,
  abandonResult,
  createGame,
  gameOptions,
  moveCount,
  needsConfirmation,
  optionsForMode,
  solitaireEngine,
  solitaireManifest,
} from '../src';

type Controller = GameController<SolitaireGame, SolitaireGameAction, SolitaireResult>;

function open(store: InMemorySaveStore, clock: FakeClock, ids: () => string, mode: 'draw-1' | 'draw-3' = 'draw-1'): Controller {
  return createGameController({
    manifest: solitaireManifest,
    engine: solitaireEngine,
    store,
    profileId: 'player-a',
    mode,
    options: optionsForMode(mode),
    clock,
    wallClock: clock,
    newSessionId: ids,
  });
}

/**
 * New game / Restart this deal, as the UI does it (README, "New game and restart"):
 * record a lost attempt when the game was played (S4, S6), abandon the session, then
 * start a new one with the chosen seed.
 */
async function endAttempt(store: InMemorySaveStore, clock: FakeClock, c: Controller, mode: string): Promise<void> {
  const game = c.getState() as SolitaireGame;
  const snap = c.getSnapshot();
  const lost = abandonResult(game);
  if (lost) {
    await store.recordResult({
      id: resultIdFor(snap.sessionId as string),
      sessionId: snap.sessionId as string,
      profileId: 'player-a',
      gameId: solitaireManifest.id,
      gameVersion: solitaireManifest.version,
      mode,
      seed: snap.seed as number,
      result: lost,
      activeMs: c.activeMs(),
      finishedAt: clock.nowEpochMs(),
    });
  }
  await c.abandon();
}

describe('undo and redo through the SDK controller', () => {
  it('every undo and redo is saved and survives a reload', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const first = open(store, clock, ids);
    await first.start({ seed: 21 });
    await first.dispatch({ type: 'draw' });
    await first.dispatch({ type: 'draw' });
    await first.dispatch({ type: 'draw' });
    const afterThree = first.getState() as SolitaireGame;
    expect(await first.dispatch({ type: 'undo' })).toMatchObject({ ok: true });
    expect(await first.dispatch({ type: 'undo' })).toMatchObject({ ok: true });
    expect(await first.dispatch({ type: 'redo' })).toMatchObject({ ok: true });
    await first.flush();
    const expected = first.getState() as SolitaireGame;
    expect(moveCount(expected)).toBe(2);
    expect(expected).toMatchObject({ undosUsed: 2, redosUsed: 1 });
    expect(expected.redo).toHaveLength(1);

    const second = open(store, clock, ids);
    expect((await second.start()).resumed).toBe(true);
    expect(second.getState()).toEqual(expected);
    // The redo stack came back too: redo reaches the state after three draws.
    await second.dispatch({ type: 'redo' });
    const g = second.getState() as SolitaireGame;
    expect(g.board).toEqual(afterThree.board);
    expect(g.history).toEqual(afterThree.history);
    expect(await second.dispatch({ type: 'redo' })).toEqual({ ok: false, error: 'nothing-to-redo' });
  });
});

describe('new game and restart this deal through the SDK controller', () => {
  it('restart of a played game records one loss and deals the same seed again', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const c = open(store, clock, ids);
    await c.start({ seed: 77 });
    const first = c.getState() as SolitaireGame;
    await c.dispatch({ type: 'draw' });
    clock.advance(5000);
    expect(needsConfirmation(c.getState() as SolitaireGame)).toBe(true); // the UI asks first

    const { seed } = gameOptions(c.getState() as SolitaireGame);
    await endAttempt(store, clock, c, 'draw-1');
    expect(store.saves.get('session-1')?.status).toBe('abandoned');
    expect([...store.results.values()]).toEqual([
      expect.objectContaining({ sessionId: 'session-1', seed: 77, result: expect.objectContaining({ outcome: 'lost', moves: 1 }) }),
    ]);

    const again = open(store, clock, ids);
    expect(await again.start({ seed })).toMatchObject({ sessionId: 'session-2', resumed: false });
    expect(again.getState()).toEqual(first); // the same initial layout
  });

  it('new game from an unplayed deal starts at once and records nothing; the draw mode can change', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const c = open(store, clock, ids);
    await c.start({ seed: 5 });
    expect(needsConfirmation(c.getState() as SolitaireGame)).toBe(false); // no question
    await endAttempt(store, clock, c, 'draw-1');
    expect(store.results.size).toBe(0);

    const next = open(store, clock, ids, 'draw-3');
    await next.start({ seed: 6 });
    expect(next.getState()).toEqual(createGame({ seed: 6, drawMode: 3 }));
  });
});
