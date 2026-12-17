import { createGameController } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import {
  type SolitaireAction,
  type SolitaireGame,
  type SolitaireResult,
  displayScore,
  formatTime,
  moveCount,
  optionsForMode,
  scoreResult,
  solitaireEngine,
  solitaireManifest,
} from '../src';
import fixture from './fixtures/winning-game.json';

const HOUR = 3_600_000;
const actions = fixture.actions as SolitaireAction[];

function controller(store: InMemorySaveStore, clock: FakeClock, ids: () => string) {
  return createGameController({
    manifest: solitaireManifest,
    engine: solitaireEngine,
    store,
    profileId: 'player-a',
    mode: 'draw-1',
    options: optionsForMode('draw-1', { scoring: 'standard', timed: true }),
    clock,
    wallClock: clock,
    newSessionId: ids,
  });
}

describe('active time, score and moves through the SDK controller (Standard, Timed)', () => {
  it('counts nothing before the first move, nothing while backgrounded or paused', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    const game = controller(store, clock, sequentialIds());
    await game.start({ seed: fixture.seed });
    clock.advance(10 * 60_000); // looking at the deal does not count
    expect(game.activeMs()).toBe(0);

    await game.dispatch(actions[0]);
    clock.advance(12_000);
    expect(game.activeMs()).toBe(12_000);

    game.background();
    clock.advance(HOUR); // a simulated hour in the background
    game.foreground();
    expect(game.activeMs()).toBe(12_000);

    game.pause();
    clock.advance(HOUR);
    game.resume();
    expect(game.activeMs()).toBe(12_000);

    clock.advance(3_000);
    expect(game.activeMs()).toBe(15_000);
    const g = game.getState() as SolitaireGame;
    expect(displayScore(g, game.activeMs())).toBe(Math.max(0, g.score - 2)); // one full 10 s
    expect(formatTime(game.activeMs())).toBe('0:15');
  });

  it('score, moves and time are identical after save and resume, and the result is complete', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const first = controller(store, clock, ids);
    await first.start({ seed: fixture.seed });
    const half = 60;
    for (const action of actions.slice(0, half)) {
      await first.dispatch(action);
      clock.advance(700);
    }
    first.background(); // the app goes away; the active time is saved
    await first.flush();
    const before = first.getState() as SolitaireGame;
    const beforeMs = first.activeMs();
    const beforeShown = displayScore(before, beforeMs);
    clock.advance(HOUR);

    const second = controller(store, clock, ids);
    await second.start();
    const after = second.getState() as SolitaireGame;
    expect(after).toEqual(before);
    expect(after.score).toBe(before.score);
    expect(moveCount(after)).toBe(half);
    expect(second.activeMs()).toBe(beforeMs);
    expect(displayScore(after, second.activeMs())).toBe(beforeShown);

    for (const action of actions.slice(half)) {
      await second.dispatch(action);
      clock.advance(700);
    }
    expect(second.getSnapshot().status).toBe('finished');
    const [record] = [...store.results.values()];
    const result = record.result as SolitaireResult;
    expect(result).toMatchObject({ outcome: 'won', moves: actions.length, scoring: 'standard', timed: true, seed: fixture.seed });
    const scored = scoreResult(result, record.activeMs);
    const seconds = Math.floor(record.activeMs / 1000);
    expect(scored.activeTimeMs).toBe(record.activeMs);
    expect(scored.score).toBe(
      Math.max(0, result.moveScore - 2 * Math.floor(seconds / 10)) + (seconds >= 30 ? Math.floor(700000 / seconds) : 0),
    );
    expect(scored.score).toBe(displayScore(second.getState() as SolitaireGame, record.activeMs));
  });
});
