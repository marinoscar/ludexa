/**
 * The results data (issue #24): a recorded result read back, the score breakdown, the
 * S1 bucket, the S7 streak and the S8 best score the results screen shows.
 */
import { describe, expect, it } from 'vitest';
import {
  type SolitaireResult,
  bestScore,
  bucketOf,
  currentStreak,
  readResultRecord,
  recapResult,
  scoreBreakdown,
  scoreResult,
  type SolitaireResultEntry,
} from '../src';

const base: SolitaireResult = {
  won: true,
  outcome: 'won',
  cardsOnFoundations: 52,
  seed: 42,
  dealAlgorithm: 1,
  drawMode: 1,
  scoring: 'standard',
  timed: false,
  pass: 2,
  recycles: 1,
  moves: 120,
  moveScore: 600,
  hintsUsed: 2,
  undosUsed: 3,
  redosUsed: 0,
};

let n = 0;
function entry(over: Partial<SolitaireResult> = {}, activeMs = 125_000, finishedAt = (n += 1)): SolitaireResultEntry {
  return { ...scoreResult({ ...base, ...over }, activeMs), sessionId: `s${finishedAt}`, finishedAt };
}

const sum = (r: SolitaireResultEntry) => scoreBreakdown(r).reduce((t, l) => t + l.value, 0);

describe('readResultRecord', () => {
  it('reads a recorded result and completes it with the time and the final score', () => {
    const e = readResultRecord({ sessionId: 'a', result: { ...base, timed: true }, activeMs: 125_400, finishedAt: 10 });
    expect(e).toMatchObject({ sessionId: 'a', finishedAt: 10, activeTimeMs: 125_400, seconds: 125, won: true, moves: 120, hintsUsed: 2, undosUsed: 3, drawMode: 1 });
    // Section 3.7: timed win, moveScore 600, 125 s → 6176.
    expect(e?.score).toBe(6176);
  });

  it('reads a lost result (S4)', () => {
    expect(readResultRecord({ sessionId: 'b', result: { ...base, won: false, outcome: 'lost', cardsOnFoundations: 9 }, activeMs: 1000, finishedAt: 1 })).toMatchObject({ won: false, outcome: 'lost' });
  });

  it('refuses anything that is not a Solitaire result', () => {
    for (const result of [null, 3, { ...base, outcome: 'abandoned' }, { ...base, drawMode: 2 }, { ...base, scoring: 'money' }, { ...base, moves: -1 }, { ...base, moveScore: 'x' }, { target: 15 }]) {
      expect(readResultRecord({ sessionId: 'c', result, activeMs: 0, finishedAt: 0 })).toBeNull();
    }
    expect(readResultRecord({ sessionId: 'c', result: base, activeMs: Number.NaN, finishedAt: 0 })).toBeNull();
  });
});

describe('scoreBreakdown (section 3)', () => {
  it('Standard untimed: the move points only', () => {
    const r = entry();
    expect(scoreBreakdown(r)).toEqual([{ label: 'Moves and cards', value: 600, text: '600' }]);
    expect(sum(r)).toBe(r.score);
  });

  it('Standard timed win: move points, the time penalty and the time bonus add up to the score', () => {
    const r = entry({ timed: true });
    expect(scoreBreakdown(r).map((l) => [l.label, l.text])).toEqual([
      ['Moves and cards', '600'],
      ['Time penalty', '\u221224'],
      ['Time bonus', '+5600'],
    ]);
    expect(sum(r)).toBe(6176);
  });

  it('Standard timed: the penalty shown is what the floor let through', () => {
    const r = entry({ timed: true, moveScore: 20, won: false, outcome: 'lost' }, 200_000);
    expect(r.score).toBe(0);
    expect(scoreBreakdown(r).map((l) => l.value)).toEqual([20, -20]);
  });

  it('Vegas: the start and 5 per card', () => {
    const r = entry({ scoring: 'vegas', moveScore: 208 });
    expect(scoreBreakdown(r).map((l) => [l.label, l.text])).toEqual([
      ['Start', '\u221252 points'],
      ['52 cards on the foundations', '+260 points'],
    ]);
    expect(sum(r)).toBe(208);
  });

  it('None: nothing', () => {
    expect(scoreBreakdown(entry({ scoring: 'none', moveScore: 0 }))).toEqual([]);
  });
});

describe('buckets, streaks and bests (S1, S7, S8)', () => {
  it('buckets by draw mode and scoring, Timed its own', () => {
    expect(bucketOf(base)).toBe('draw-1/standard');
    expect(bucketOf({ ...base, timed: true })).toBe('draw-1/standard-timed');
    expect(bucketOf({ ...base, drawMode: 3, scoring: 'vegas', timed: true })).toBe('draw-3/vegas');
  });

  it('counts consecutive wins by end time; a loss resets it', () => {
    const lost = { won: false, outcome: 'lost' } as const;
    expect(currentStreak([])).toBe(0);
    expect(currentStreak([entry({}, 1, 1), entry(lost, 1, 2), entry({}, 1, 3), entry({}, 1, 4)])).toBe(2);
    // Order of the list does not matter, only the end time.
    expect(currentStreak([entry({}, 1, 4), entry(lost, 1, 5), entry({}, 1, 3)])).toBe(0);
  });

  it('the best score is the highest won score', () => {
    expect(bestScore([entry({ moveScore: 500 }), entry({ moveScore: 700, won: false, outcome: 'lost' }), entry({ moveScore: 650 })])).toBe(650);
    expect(bestScore([entry({ scoring: 'none', moveScore: 0 })])).toBeNull();
  });
});

describe('recapResult', () => {
  it('compares with the earlier results of the same bucket only, ignoring this session', () => {
    const past = [entry({ moveScore: 500 }, 1, 1), entry({ moveScore: 900, drawMode: 3 }, 1, 2), entry({ moveScore: 550 }, 1, 3)];
    const current = { ...entry({ moveScore: 620 }, 1, 4), sessionId: 'now' };
    const recap = recapResult(current, [...past, { ...current, moveScore: 0 }]);
    expect(recap).toMatchObject({ bucket: 'draw-1/standard', previousBest: 550, newBest: true, streak: 3, achievements: [] });
    expect(recapResult({ ...current, score: 540 }, past)).toMatchObject({ previousBest: 550, newBest: false });
  });

  it('the first scored win is a best; None never is', () => {
    expect(recapResult(entry(), [])).toMatchObject({ previousBest: null, newBest: true, streak: 1 });
    expect(recapResult(entry({ scoring: 'none', moveScore: 0 }), [])).toMatchObject({ previousBest: null, newBest: false, breakdown: [] });
  });
});
