import { describe, expect, it } from 'vitest';
import { type SolitaireAction, create, deserialize, getResult, isWon, reduce, serialize, solitaireEngine } from '../src/engine';
import fixture from './fixtures/winning-game.json';

describe('a scripted winning game', () => {
  it(`seed ${fixture.seed}, draw ${fixture.drawMode}, reaches the win state`, () => {
    let s = create({ seed: fixture.seed, drawMode: fixture.drawMode as 1, scoring: fixture.scoring as 'standard' });
    let toFoundation = 0;
    fixture.actions.forEach((action, i) => {
      expect(isWon(s), `won early at step ${i}`).toBe(false);
      const r = reduce(s, action as SolitaireAction);
      if ('error' in r) throw new Error(`step ${i} refused: ${r.error}`);
      if (r.events[0].to.startsWith('F')) toFoundation++;
      // Save and resume mid-game: the replay continues identically.
      s = deserialize(serialize(r.state));
    });
    expect(isWon(s)).toBe(true);
    expect(solitaireEngine.isFinished(s)).toBe(true);
    expect(toFoundation).toBeGreaterThanOrEqual(52);
    expect(getResult(s)).toMatchObject({ won: true, cardsOnFoundations: 52, seed: fixture.seed, drawMode: 1 });
    expect(s.stock).toHaveLength(0);
    expect(s.waste).toHaveLength(0);
    expect(s.tableau.every((c) => c.length === 0)).toBe(true);
  });
});
