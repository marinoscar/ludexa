import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type MoveKind,
  type MoveRecord,
  type SolitaireGame,
  cardsOnFoundations,
  createGame,
  displayScore,
  legalMoves,
  moveCount,
  nextScore,
  play,
  scoreOf,
  scoreResult,
  standardDelta,
  standardDisplay,
  timeBonus,
  timePenalty,
  vegasScore,
} from '../src/engine';
import { position } from './helpers/build';

const rec = (kind: MoveKind, flipped = false, recycleNumber: number | null = null): MoveRecord => ({
  kind,
  from: 'T0',
  to: 'T1',
  cards: [],
  flipped: flipped ? 'AS' : null,
  recycleNumber,
  pass: 1,
});

describe('Standard deltas (section 3.1)', () => {
  it.each<[MoveKind, boolean, 1 | 3, number | null, number]>([
    ['wasteToTableau', false, 1, null, 5],
    ['wasteToFoundation', false, 1, null, 10],
    ['tableauToFoundation', false, 1, null, 10],
    ['tableauToFoundation', true, 1, null, 15],
    ['foundationToTableau', false, 1, null, -15],
    ['tableauToTableau', false, 1, null, 0],
    ['tableauToTableau', true, 1, null, 5],
    ['draw', false, 1, null, 0],
    ['draw', false, 3, null, 0],
    ['flip', true, 1, null, 5], // explicit flip scores like an auto-flip
    ['recycle', false, 1, 1, -100],
    ['recycle', false, 1, 7, -100],
    ['recycle', false, 3, 1, 0],
    ['recycle', false, 3, 2, 0],
    ['recycle', false, 3, 3, -20],
    ['recycle', false, 3, 9, -20],
  ])('%s (flip %s, draw %i, recycle %s) → %i', (kind, flipped, draw, recycleNumber, delta) => {
    expect(standardDelta(kind, flipped, draw, recycleNumber)).toBe(delta);
  });
});

describe('Vegas deltas (section 3.3)', () => {
  it.each<[MoveKind, number]>([
    ['wasteToFoundation', 5],
    ['tableauToFoundation', 5],
    ['foundationToTableau', -5],
    ['wasteToTableau', 0],
    ['tableauToTableau', 0],
    ['draw', 0],
    ['recycle', 0],
    ['flip', 0],
  ])('%s → %i, no floor', (kind, delta) => {
    expect(nextScore('vegas', 3, -52, rec(kind, true, 1))).toBe(-52 + delta);
  });
  it('None never scores', () => {
    expect(nextScore('none', 1, 0, rec('wasteToFoundation', true))).toBe(0);
    expect(nextScore('none', 1, 0, rec('recycle', false, 1))).toBe(0);
  });
});

describe('the record worked examples (section 3.7)', () => {
  it('Standard, running score', () => {
    const s = (score: number, r: MoveRecord, draw: 1 | 3 = 1) => nextScore('standard', draw, score, r);
    expect(s(0, rec('wasteToFoundation'))).toBe(10);
    expect(s(0, rec('tableauToFoundation', true))).toBe(15);
    expect(s(0, rec('tableauToTableau', true))).toBe(5);
    expect(s(40, rec('foundationToTableau'))).toBe(25);
    expect(s(10, rec('foundationToTableau'))).toBe(0); // floor
    expect(s(150, rec('recycle', false, 1))).toBe(50);
    expect(s(60, rec('recycle', false, 1))).toBe(0); // floor
    const draw3 = [1, 2, 3, 4].map((n) => rec('recycle', false, n));
    let score = 100;
    const after = draw3.map((r) => (score = s(score, r, 3)));
    expect(after).toEqual([100, 100, 80, 60]);
    expect(scoreOf('standard', 3, draw3, 100)).toBe(60);
  });

  it.each([
    [500, 95, false, 482],
    [20, 200, false, 0],
    [600, 125, true, 6176],
    [600, 29, true, 596],
    [600, 30, true, 23927],
  ])('Timed: moveScore %i at %i s (won %s) → %i', (moveScore, seconds, won, shown) => {
    expect(standardDisplay(moveScore, true, seconds, won)).toBe(shown);
  });

  it('untimed Standard shows the move-score; the time rules alone', () => {
    expect(standardDisplay(600, false, 125, true)).toBe(600);
    expect(timePenalty(9)).toBe(0);
    expect(timePenalty(10)).toBe(2);
    expect(timePenalty(95)).toBe(18);
    expect(timeBonus(30, false)).toBe(0);
    expect(timeBonus(30, true)).toBe(23333);
  });

  it('Vegas: −52 for a new deal, −7 with 9 cards up after one came back, +208 at a win', () => {
    expect(vegasScore(0)).toBe(-52);
    expect(vegasScore(10 - 1)).toBe(-7);
    expect(vegasScore(52)).toBe(208);
    expect(createGame({ seed: 1, scoring: 'vegas' }).score).toBe(-52);
  });
});

describe('the game keeps score as a function of its history', () => {
  const modes = fc.record({
    drawMode: fc.constantFrom(1 as const, 3 as const),
    scoring: fc.constantFrom('standard' as const, 'vegas' as const, 'none' as const),
  });
  it('score = fold of the records; Vegas = −52 + 5 × foundation cards; moves = history length', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), modes, fc.array(fc.nat(), { maxLength: 150 }), (seed, m, steps) => {
        let g: SolitaireGame = createGame({ seed, ...m });
        for (const pick of steps) {
          const moves = legalMoves(g.board);
          if (!moves.length) break;
          const r = play(g, moves[pick % moves.length]);
          if ('error' in r) throw new Error(r.error);
          g = r.game;
          const records = g.history.map((h) => h.record);
          expect(g.score).toBe(scoreOf(m.scoring, m.drawMode, records));
          if (m.scoring === 'vegas') expect(g.score).toBe(vegasScore(cardsOnFoundations(g.board)));
          if (m.scoring === 'standard') expect(g.score).toBeGreaterThanOrEqual(0);
          expect(moveCount(g)).toBe(g.history.length);
          expect(g.everActed).toBe(true);
          const last = g.history[g.history.length - 1];
          expect(nextScore(m.scoring, m.drawMode, last.scoreBefore, last.record)).toBe(g.score);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('an explicit flip scores +5 in Standard and nothing in Vegas', () => {
    for (const [scoring, delta] of [
      ['standard', 5],
      ['vegas', 0],
    ] as const) {
      const g = { ...createGame({ seed: 1, scoring }), board: position({ scoring, tableau: ['8d 9c'] }) };
      const start = { ...g, start: g.board, score: scoring === 'vegas' ? -52 : 0 };
      const r = play(start, { type: 'flip', column: 'T0' });
      if ('error' in r) throw new Error(r.error);
      expect(r.game.score - start.score).toBe(delta);
      expect(moveCount(r.game)).toBe(1);
    }
  });

  it('a refused action changes nothing, not even the counters', () => {
    const g = createGame({ seed: 1 });
    const r = play(g, { type: 'recycle' });
    expect(r).toEqual({ error: 'stock-not-empty' });
    expect(g).toEqual(createGame({ seed: 1 }));
  });
});

describe('displayScore and the result', () => {
  it('reads active time only through its argument', () => {
    const g = createGame({ seed: 3, scoring: 'standard', timed: true });
    expect(displayScore(g, 0)).toBe(0);
    expect(displayScore(g, 125_999)).toBe(0); // floor at 0
    expect(displayScore(createGame({ seed: 3, scoring: 'none' }), 5000)).toBeNull();
    expect(displayScore(createGame({ seed: 3, scoring: 'vegas' }), 5000)).toBe(-52);
  });

  it('scoreResult completes a result with the active time', () => {
    const base = {
      won: true as const,
      outcome: 'won' as const,
      cardsOnFoundations: 52,
      seed: 9,
      dealAlgorithm: 1 as const,
      drawMode: 1 as const,
      scoring: 'standard' as const,
      timed: true,
      pass: 1,
      recycles: 0,
      moves: 120,
      moveScore: 600,
      hintsUsed: 0,
      undosUsed: 0,
      redosUsed: 0,
    };
    expect(scoreResult(base, 125_400)).toMatchObject({ activeTimeMs: 125_400, seconds: 125, score: 6176 });
    expect(scoreResult({ ...base, timed: false }, 125_400).score).toBe(600);
    expect(scoreResult({ ...base, scoring: 'vegas', moveScore: 208 }, 1).score).toBe(208);
    expect(scoreResult({ ...base, scoring: 'none', moveScore: 0 }, 1).score).toBeNull();
  });
});
