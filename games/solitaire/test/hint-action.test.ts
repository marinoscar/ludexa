import { describe, expect, it } from 'vitest';
import {
  createGame,
  deserializeGame,
  getResult,
  play,
  rankHints,
  reduceForSdk,
  serializeGame,
  solitaireEngine,
  type SolitaireAction,
  type SolitaireGame,
  type SolitaireGameAction,
} from '../src';
import win from './fixtures/winning-game.json';
import { deepFreeze } from './helpers/build';

function must(g: SolitaireGame, a: SolitaireGameAction): SolitaireGame {
  const r = play(deepFreeze(g), a);
  if ('error' in r) throw new Error(`refused: ${r.error}`);
  return r.game;
}

describe('the hint action (section 5.2: each hint shown adds 1 to hintsUsed)', () => {
  it('adds 1 to hintsUsed and changes nothing else; the board object is kept', () => {
    const g = createGame({ seed: 42 });
    const r = play(deepFreeze(g), { type: 'hint' });
    if ('error' in r) throw new Error(r.error);
    expect(r.hinted).toBe(true);
    expect(r.records).toEqual([]);
    expect(r.game.hintsUsed).toBe(1);
    expect(r.game.board).toBe(g.board);
    expect({ ...r.game, hintsUsed: 0 }).toEqual(g);
    expect(r.game.everActed).toBe(false);
  });

  it('is not an action: no history entry, no move, the redo stack and the score stay', () => {
    let g = createGame({ seed: 42 });
    const first = rankHints(g.board)[0]!.action;
    g = must(g, first);
    g = must(g, { type: 'undo' });
    const before = g;
    g = must(g, { type: 'hint' });
    g = must(g, { type: 'hint' });
    expect(g.history).toBe(before.history);
    expect(g.redo).toBe(before.redo);
    expect(g.score).toBe(before.score);
    expect(g.hintsUsed).toBe(2);
    // Redo still works after hints.
    expect(must(g, { type: 'redo' }).history).toHaveLength(1);
  });

  it('is saved and resumed (save schema v3 already holds hintsUsed)', () => {
    let g = createGame({ seed: 9 });
    g = must(must(g, { type: 'hint' }), { type: 'hint' });
    const back = deserializeGame(JSON.parse(JSON.stringify(serializeGame(g))), 3);
    expect(back).toEqual(g);
    expect(back.hintsUsed).toBe(2);
    expect(solitaireEngine.validate(serializeGame(g))).toBe(true);
  });

  it('the SDK reduce reports it as a `hint` game event', () => {
    const r = reduceForSdk(createGame({ seed: 1 }), { type: 'hint' });
    if ('error' in r) throw new Error(r.error);
    expect(r.events).toEqual([{ type: 'hint', payload: { hintsUsed: 1 } }]);
  });

  it('counts in the result of a won game', () => {
    let g = createGame({ seed: win.seed, drawMode: win.drawMode as 1, scoring: win.scoring as 'standard' });
    win.actions.forEach((a, i) => {
      if (i % 20 === 0) g = must(g, { type: 'hint' });
      g = must(g, a as SolitaireAction);
    });
    expect(getResult(g)).toMatchObject({ won: true, hintsUsed: Math.ceil(win.actions.length / 20) });
  });
});
