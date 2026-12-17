/* eslint-disable @typescript-eslint/no-explicit-any -- these tests corrupt untyped save payloads on purpose */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type SolitaireAction,
  type SolitaireGame,
  type SolitaireSaveError,
  abandonResult,
  attemptOutcomeOnAbandon,
  canRedo,
  canUndo,
  create,
  createGame,
  deserializeGame,
  gameOptions,
  lastAction,
  legalMoves,
  moveCount,
  needsConfirmation,
  newGame,
  play,
  restartDeal,
  serializeGame,
  solitaireEngine,
} from '../src';
import v2 from './fixtures/save-v2.json';
import win from './fixtures/winning-game.json';
import { clone, deepFreeze } from './helpers/build';

const modesArb = fc.record({
  drawMode: fc.constantFrom(1 as const, 3 as const),
  scoring: fc.constantFrom('standard' as const, 'vegas' as const, 'none' as const),
  timed: fc.boolean(),
});

function must(g: SolitaireGame, a: Parameters<typeof play>[1]): SolitaireGame {
  const r = play(deepFreeze(g), a);
  if ('error' in r) throw new Error(`refused: ${r.error}`);
  return r.game;
}

function walk(g: SolitaireGame, steps: number[]): SolitaireGame[] {
  const states = [g];
  for (const pick of steps) {
    const moves = legalMoves(g.board);
    if (!moves.length) break;
    g = must(g, moves[pick % moves.length]);
    states.push(g);
  }
  return states;
}

/** Everything that undo and redo must restore exactly: all but the redo stack and the undo/redo counters. */
const core = (g: SolitaireGame) => ({
  board: g.board,
  start: g.start,
  history: g.history,
  score: g.score,
  moves: moveCount(g),
  hintsUsed: g.hintsUsed,
});

describe('undo and redo (R15)', () => {
  it('undoing every move returns the exact initial game; redoing every move returns the exact final game', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), modesArb, fc.array(fc.nat(), { maxLength: 120 }), (seed, modes, steps) => {
        const states = walk(createGame({ seed, ...modes }), steps);
        let g = states[states.length - 1];
        for (let i = states.length - 2; i >= 0; i--) {
          g = must(g, { type: 'undo' });
          expect(core(g)).toEqual(core(states[i])); // piles, waste fan, pass, score, move count
        }
        expect(core(g)).toEqual(core(createGame({ seed, ...modes })));
        expect(g.undosUsed).toBe(states.length - 1);
        expect(g.redo).toHaveLength(states.length - 1);
        expect(g.everActed).toBe(states.length > 1);
        expect(play(g, { type: 'undo' })).toEqual({ error: 'nothing-to-undo' });
        for (let i = 1; i < states.length; i++) {
          g = must(g, { type: 'redo' });
          expect(core(g)).toEqual(core(states[i]));
        }
        expect(g.redo).toEqual([]);
        expect(g.redosUsed).toBe(states.length - 1);
        expect(play(g, { type: 'redo' })).toEqual({ error: 'nothing-to-redo' });
        // The round trip survives a save at every point.
        expect(deserializeGame(JSON.parse(JSON.stringify(serializeGame(g))))).toEqual(g);
      }),
      { numRuns: 80 },
    );
  });

  it('a new move clears the redo stack; redo after a partial undo replays in order', () => {
    const states = walk(createGame({ seed: 5, drawMode: 3 }), [0, 3, 1, 4, 2, 2]);
    let g = states[states.length - 1];
    g = must(must(g, { type: 'undo' }), { type: 'undo' });
    expect(canRedo(g)).toBe(true);
    const savedWithRedo = deserializeGame(clone(serializeGame(g)));
    expect(savedWithRedo).toEqual(g); // the redo stack is saved and validated
    expect(core(must(g, { type: 'redo' }))).toEqual(core(states[states.length - 2]));
    const fresh = must(g, legalMoves(g.board)[0]);
    expect(fresh.redo).toEqual([]);
    expect(canRedo(fresh)).toBe(false);
    expect(play(fresh, { type: 'redo' })).toEqual({ error: 'nothing-to-redo' });
  });

  it('undo restores the stored score exactly, even when the floor clipped (no undo penalty)', () => {
    // Standard draw 1: a recycle at score 0 stays 0 (floor); undo goes back to the score before.
    let g = createGame({ seed: 11, drawMode: 1, scoring: 'standard' });
    while (g.board.stock.length) g = must(g, { type: 'draw' });
    const move = legalMoves(g.board).find((a) => a.type === 'move' && a.from === 'waste');
    if (move) g = must(g, move);
    const before = g.score;
    expect(g.board.stock).toHaveLength(0);
    expect(g.board.waste.length).toBeGreaterThan(0);
    const after = must(g, { type: 'recycle' });
    expect(after.score).toBe(Math.max(0, before - 100));
    expect(after.board.pass).toBe(2);
    const undone = must(after, { type: 'undo' });
    expect(undone.score).toBe(before);
    expect(undone.board).toEqual(g.board); // pass 1, waste and fan back
    expect(undone.board.pass).toBe(1);
  });

  it('lastAction is the action before the undone one', () => {
    let g = createGame({ seed: 2 });
    expect(lastAction(g)).toBeUndefined();
    const a1 = legalMoves(g.board)[0];
    g = must(g, a1);
    const a2: SolitaireAction = { type: 'draw' };
    g = must(g, a2);
    expect(lastAction(g)).toEqual(a2);
    g = must(g, { type: 'undo' });
    expect(lastAction(g)).toEqual(a1);
    g = must(g, { type: 'undo' });
    expect(lastAction(g)).toBeUndefined();
    expect(canUndo(g)).toBe(false);
  });

  it('a refused undo or redo leaves the game unchanged', () => {
    const g = deepFreeze(createGame({ seed: 4 }));
    const before = clone(g);
    expect(play(g, { type: 'undo' })).toEqual({ error: 'nothing-to-undo' });
    expect(play(g, { type: 'redo' })).toEqual({ error: 'nothing-to-redo' });
    expect(g).toEqual(before);
  });

  it('the SDK reduce reports undo and redo as game events', () => {
    const g = must(createGame({ seed: 3 }), { type: 'draw' });
    const u = solitaireEngine.reduce(g, { type: 'undo' });
    if ('error' in u) throw new Error(u.error);
    expect(u.events).toEqual([{ type: 'undo', payload: expect.objectContaining({ kind: 'draw' }) }]);
    const r = solitaireEngine.reduce(u.state, { type: 'redo' });
    if ('error' in r) throw new Error(r.error);
    expect(r.events?.map((e) => e.type)).toEqual(['redo', 'draw']);
  });
});

describe('new game and restart this deal', () => {
  it('restart gives the same initial layout and modes as the first deal', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), modesArb, fc.array(fc.nat(), { maxLength: 40 }), (seed, modes, steps) => {
        const first = createGame({ seed, ...modes });
        const played = walk(first, steps).at(-1)!;
        const again = restartDeal(played);
        expect(again).toEqual(first);
        expect(again.board).toEqual(create({ seed, ...modes }));
        expect(gameOptions(again)).toEqual({ seed, ...modes });
      }),
      { numRuns: 60 },
    );
  });

  it('restart of a resumed (migrated v2) game deals its seed again', () => {
    const g = deserializeGame(clone(v2), 2);
    expect(restartDeal(g).board).toEqual(create({ seed: g.board.seed, drawMode: g.board.drawMode }));
  });

  it('new game deals the options it is given (keep or change the draw mode)', () => {
    const g = createGame({ seed: 1, drawMode: 1 });
    expect(newGame({ ...gameOptions(g), seed: 99 }).board.seed).toBe(99);
    expect(newGame({ ...gameOptions(g), seed: 99, drawMode: 3 }).board.drawMode).toBe(3);
  });

  it('asks for confirmation only when a move was made, also after undoing it', () => {
    let g = createGame({ seed: 6 });
    expect(needsConfirmation(g)).toBe(false);
    expect(attemptOutcomeOnAbandon(g)).toBeNull();
    expect(abandonResult(g)).toBeNull();
    expect(play(g, { type: 'recycle' })).toHaveProperty('error'); // a refused action is not play
    g = must(g, { type: 'draw' });
    expect(needsConfirmation(g)).toBe(true);
    g = must(g, { type: 'undo' });
    expect(moveCount(g)).toBe(0);
    expect(needsConfirmation(g)).toBe(true); // S2: a draw is play, even when undone
    expect(attemptOutcomeOnAbandon(g)).toBe('lost');
    expect(abandonResult(g)).toMatchObject({ outcome: 'lost', won: false, moves: 0, undosUsed: 1, seed: 6 });
  });

  it('a won game is not counted again when it is left', () => {
    let g = createGame({ seed: win.seed });
    for (const a of win.actions as SolitaireAction[]) g = must(g, a);
    expect(attemptOutcomeOnAbandon(g)).toBeNull();
    expect(abandonResult(g)).toBeNull();
    expect(solitaireEngine.getResult(g)).toMatchObject({ outcome: 'won', won: true, undosUsed: 0, redosUsed: 0 });
  });
});

describe('save schema v3: redo stack and counters', () => {
  it('migrates the v2 fixture: same board, history and score, empty redo, zero counters', () => {
    const g = deserializeGame(clone(v2), 2);
    expect(g.board).toEqual(deserializeGame(clone(v2), 2).board);
    expect(g.history).toHaveLength((v2 as any).history.length);
    expect(g.score).toBe((v2 as any).score);
    expect(g).toMatchObject({ redo: [], undosUsed: 0, redosUsed: 0, everActed: true });
    expect(solitaireEngine.migrate!(clone(v2), 2)).toMatchObject({ redo: [], undosUsed: 0, redosUsed: 0 });
    // It undoes like any other game.
    const u = must(g, { type: 'undo' });
    expect(u.score).toBe((v2 as any).history.at(-1).scoreBefore);
  });

  it.each<[string, (d: any) => void, string]>([
    ['a redo entry that is illegal from the board', (d) => (d.redo[0].action = { type: 'recycle' }), 'bad-history'],
    ['a tampered redo record', (d) => (d.redo[0].record.cards = ['KS']), 'bad-history'],
    ['a tampered redo score', (d) => (d.redo[0].scoreBefore += 1), 'bad-score'],
    ['a redo stack that is not an array', (d) => (d.redo = null), 'bad-history'],
    ['negative undosUsed', (d) => (d.undosUsed = -1), 'bad-counter'],
    ['missing redosUsed', (d) => delete d.redosUsed, 'bad-counter'],
  ])('refuses %s', (_name, edit, reason) => {
    const states = walk(createGame({ seed: 12 }), [1, 2, 3, 4, 5]);
    const g = must(must(states.at(-1)!, { type: 'undo' }), { type: 'undo' });
    const d = clone(serializeGame(g)) as any;
    edit(d);
    try {
      deserializeGame(d, 3);
    } catch (e) {
      expect((e as SolitaireSaveError).reason).toBe(reason);
      return;
    }
    throw new Error('accepted an invalid payload');
  });
});
