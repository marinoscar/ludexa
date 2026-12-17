import { describe, expect, it } from 'vitest';
import {
  type SolitaireAction,
  createGame,
  deserialize,
  getResult,
  isWon,
  moveCount,
  play,
  serialize,
  solitaireEngine,
} from '../src/engine';
import fixture from './fixtures/winning-game.json';

describe('a scripted winning game', () => {
  it(`seed ${fixture.seed}, draw ${fixture.drawMode}, reaches the win state`, () => {
    let g = createGame({ seed: fixture.seed, drawMode: fixture.drawMode as 1, scoring: fixture.scoring as 'standard' });
    let toFoundation = 0;
    fixture.actions.forEach((action, i) => {
      expect(isWon(g.board), `won early at step ${i}`).toBe(false);
      expect(getResult(g)).toBeNull();
      const r = play(g, action as SolitaireAction);
      if ('error' in r) throw new Error(`step ${i} refused: ${r.error}`);
      if (r.records[0].to.startsWith('F')) toFoundation++;
      // Save and resume mid-game (save schema v3): the replay continues identically.
      g = deserialize(JSON.parse(JSON.stringify(serialize(r.game))), 3);
      expect(g).toEqual(r.game);
    });
    const s = g.board;
    expect(isWon(s)).toBe(true);
    expect(solitaireEngine.isFinished(g)).toBe(true);
    expect(toFoundation).toBeGreaterThanOrEqual(52);
    expect(moveCount(g)).toBe(fixture.actions.length);
    expect(getResult(g)).toMatchObject({
      won: true,
      outcome: 'won',
      cardsOnFoundations: 52,
      seed: fixture.seed,
      drawMode: 1,
      moves: fixture.actions.length,
      hintsUsed: 0,
    });
    expect(s.stock).toHaveLength(0);
    expect(s.waste).toHaveLength(0);
    expect(s.tableau.every((c) => c.length === 0)).toBe(true);
  });
});
