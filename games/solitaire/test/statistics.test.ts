/**
 * Statistics, streaks and achievements (issue #27; design record section 6), from a
 * fixture of recorded results whose numbers are worked out by hand below.
 */
import { createGameSettings, STATS_RESET_KEY, type GameResultRecord } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import {
  QUICK_WIN_MS,
  abandonResult,
  achievementsEarnedBy,
  bucketLabel,
  createGame,
  play,
  readEntries,
  recapResult,
  scoreResult,
  solitaireAchievements,
  solitaireModule,
  solitaireResultsSummary,
  solitaireStatistics,
  solitaireStats,
  winRatePercent,
  type SolitaireGame,
  type SolitaireResult,
  type SolitaireResultEntry,
} from '../src';

const base: SolitaireResult = {
  won: true,
  outcome: 'won',
  cardsOnFoundations: 52,
  seed: 7,
  dealAlgorithm: 1,
  drawMode: 1,
  scoring: 'standard',
  timed: false,
  pass: 1,
  recycles: 0,
  moves: 100,
  moveScore: 500,
  hintsUsed: 1,
  undosUsed: 1,
  redosUsed: 0,
};

const lost = { won: false, outcome: 'lost', cardsOnFoundations: 9 } as const;

function record(sessionId: string, finishedAt: number, seconds: number, over: Partial<SolitaireResult> = {}): GameResultRecord {
  return {
    id: `r-${sessionId}`,
    sessionId,
    profileId: 'player-a',
    gameId: 'solitaire',
    gameVersion: '0.3.0',
    mode: (over.drawMode ?? 1) === 3 ? 'draw-3' : 'draw-1',
    seed: 7,
    result: { ...base, ...over },
    activeMs: seconds * 1000,
    finishedAt,
  };
}

/**
 * The fixture, in end-time order (given out of order on purpose):
 *   s1 Draw 1 Standard  won  120 moves  600 pts  125 s  hints 2 undos 3
 *   s2 Draw 1 Standard  lost  40 moves   50 pts  200 s
 *   s3 Draw 1 Standard  won  100 moves  650 pts  400 s  hints 0 undos 1
 *   s4 Draw 1 Standard  won  110 moves  580 pts  290 s  hints 0 undos 0
 *   s5 Draw 3 Vegas     won  150 moves  208 pts  600 s  hints 1 undos 2
 *   s6 Draw 3 Vegas     lost  30 moves   −7 pts  100 s
 */
const FIXTURE: GameResultRecord[] = [
  record('s5', 5_000, 600, { drawMode: 3, scoring: 'vegas', moves: 150, moveScore: 208, hintsUsed: 1, undosUsed: 2 }),
  record('s1', 1_000, 125, { moves: 120, moveScore: 600, hintsUsed: 2, undosUsed: 3 }),
  record('s3', 3_000, 400, { moves: 100, moveScore: 650, hintsUsed: 0, undosUsed: 1 }),
  record('s2', 2_000, 200, { ...lost, moves: 40, moveScore: 50 }),
  record('s6', 6_000, 100, { ...lost, drawMode: 3, scoring: 'vegas', moves: 30, moveScore: -7 }),
  record('s4', 4_000, 290, { moves: 110, moveScore: 580, hintsUsed: 0, undosUsed: 0 }),
];

const figures = (stats: ReturnType<typeof solitaireStatistics>, group: string) =>
  Object.fromEntries(stats.groups.find((g) => g.id === group)!.figures.map((f) => [f.id, f.value]));

describe('solitaireStats (S8), hand-checked against the fixture', () => {
  const entries = readEntries(FIXTURE);

  it('combined: W L W W W L', () => {
    expect(solitaireStats(entries, 'all')).toEqual({
      played: 6,
      won: 4,
      lost: 2,
      winRate: 67, // 4 / 6 = 66.7 %, rounded half up
      currentStreak: 0,
      bestStreak: 3, // s3, s4, s5
      bestScore: null, // scores of different modes do not compare
      fastestWinMs: 125_000, // s1
      fewestMoves: 100, // s3
      averageMs: 285_833, // (125 + 200 + 400 + 290 + 600 + 100) s / 6, rounded down
      totalMs: 1_715_000,
    });
  });

  it('Draw 1 · Standard: W L W W', () => {
    expect(solitaireStats(entries, 'draw-1/standard')).toEqual({
      played: 4,
      won: 3,
      lost: 1,
      winRate: 75,
      currentStreak: 2,
      bestStreak: 2,
      bestScore: 650,
      fastestWinMs: 125_000,
      fewestMoves: 100,
      averageMs: 253_750,
      totalMs: 1_015_000,
    });
  });

  it('Draw 3 · Vegas: W L', () => {
    expect(solitaireStats(entries, 'draw-3/vegas')).toMatchObject({ played: 2, won: 1, lost: 1, winRate: 50, currentStreak: 0, bestStreak: 1, bestScore: 208, fastestWinMs: 600_000, fewestMoves: 150, averageMs: 350_000, totalMs: 700_000 });
  });

  it('a bucket never played: zeros and no values', () => {
    expect(solitaireStats(entries, 'draw-3/none')).toEqual({ played: 0, won: 0, lost: 0, winRate: null, currentStreak: 0, bestStreak: 0, bestScore: null, fastestWinMs: null, fewestMoves: null, averageMs: null, totalMs: 0 });
  });

  it('the figures as the page shows them', () => {
    const stats = solitaireStatistics(FIXTURE, null);
    expect(stats.groups.map((g) => g.label)).toEqual([
      'All modes',
      'Draw 1 · Standard',
      'Draw 1 · Standard, timed',
      'Draw 1 · Vegas',
      'Draw 1 · No score',
      'Draw 3 · Standard',
      'Draw 3 · Standard, timed',
      'Draw 3 · Vegas',
      'Draw 3 · No score',
    ]);
    expect(figures(stats, 'all')).toEqual({
      played: '6',
      won: '4',
      lost: '2',
      'win-rate': '67%',
      'current-streak': '0',
      'best-streak': '3',
      'fastest-win': '2:05',
      'fewest-moves': '100',
      'average-time': '4:45',
      'total-time': '28:35',
    });
    expect(figures(stats, 'draw-3/vegas')['best-score']).toBe('+208 points');
    expect(figures(stats, 'draw-1/standard')).toMatchObject({ 'best-score': '650', 'average-time': '4:13', 'total-time': '16:55' });
    expect(figures(stats, 'draw-1/none')).not.toHaveProperty('best-score');
    expect(figures(stats, 'draw-1/none')).toMatchObject({ 'win-rate': '\u2014', 'fastest-win': '\u2014' });
  });

  it('win rate is a whole percent rounded half up', () => {
    expect(winRatePercent(0, 0)).toBeNull();
    expect(winRatePercent(1, 8)).toBe(13); // 12.5
    expect(winRatePercent(1, 3)).toBe(33);
    expect(winRatePercent(2, 3)).toBe(67);
    expect(winRatePercent(5, 5)).toBe(100);
  });

  it('labels', () => {
    expect(bucketLabel('draw-3/standard-timed')).toBe('Draw 3 · Standard, timed');
  });
});

describe('derived from the records: import, sync, relaunch (S10)', () => {
  it('importing the same results twice changes no number and no earned date', () => {
    const once = solitaireStatistics(FIXTURE, null);
    const copies = FIXTURE.map((r) => ({ ...r, id: `${r.id}-copy` })); // another device's copy of the same sessions
    expect(solitaireStatistics([...FIXTURE, ...FIXTURE], null)).toEqual(once);
    expect(solitaireStatistics([...copies, ...FIXTURE].reverse(), null)).toEqual(once);
  });

  it('a result that is not Solitaire\u2019s is ignored', () => {
    const odd = { ...FIXTURE[0]!, sessionId: 'x', result: { target: 15 } };
    expect(solitaireStatistics([...FIXTURE, odd], null)).toEqual(solitaireStatistics(FIXTURE, null));
  });

  it('a reset counts only later results, keeps the achievements and deletes nothing', () => {
    const before = [...FIXTURE];
    const stats = solitaireStatistics(FIXTURE, 4_000); // s5, s6 remain
    expect(figures(stats, 'all')).toMatchObject({ played: '2', won: '1', 'best-streak': '1' });
    expect(figures(stats, 'draw-1/standard')).toMatchObject({ played: '0' });
    expect(stats.achievements).toEqual(solitaireStatistics(FIXTURE, null).achievements);
    expect(FIXTURE).toEqual(before);
  });
});

describe('streaks (S2–S7)', () => {
  const entry = (sessionId: string, finishedAt: number, result: SolitaireResult): SolitaireResultEntry => ({ ...scoreResult(result, 60_000), sessionId, finishedAt });
  const fresh = (): SolitaireGame => createGame({ seed: 7, drawMode: 1 });
  const drawn = (): SolitaireGame => {
    const out = play(fresh(), { type: 'draw' });
    if (!('game' in out)) throw new Error('draw refused');
    return out.game;
  };
  const streak = (list: SolitaireResultEntry[]) => solitaireStats(list, 'draw-1/standard').currentStreak;
  const win = (id: string, at: number) => entry(id, at, base);

  it('a win adds one, a loss resets to 0', () => {
    expect(streak([win('a', 1), win('b', 2)])).toBe(2);
    expect(streak([win('a', 1), win('b', 2), entry('c', 3, { ...base, ...lost })])).toBe(0);
    expect(solitaireStats([win('a', 1), win('b', 2), entry('c', 3, { ...base, ...lost }), win('d', 4)], 'draw-1/standard').bestStreak).toBe(2);
  });

  it('an abandoned game without an action records nothing and leaves the streak alone (S5)', () => {
    expect(abandonResult(fresh())).toBeNull();
    expect(streak([win('a', 1), win('b', 2)])).toBe(2);
  });

  it('an abandoned game with an action is a loss and breaks the streak (S2, S4), even after undo took it back', () => {
    const played = abandonResult(drawn());
    expect(played).toMatchObject({ outcome: 'lost', won: false });
    const undone = play(drawn(), { type: 'undo' });
    const afterUndo = 'game' in undone ? abandonResult(undone.game) : null;
    expect(afterUndo).toMatchObject({ outcome: 'lost' });
    expect(streak([win('a', 1), win('b', 2), entry('c', 3, played!)])).toBe(0);
  });

  it('restart this deal ends a played attempt as a loss, then the restart counts on its own (S6)', () => {
    const attempt = abandonResult(drawn())!; // restart: the attempt is recorded as lost
    const restartWin = { ...base, seed: attempt.seed };
    const list = [win('a', 1), entry('b', 2, attempt), entry('c', 3, restartWin)];
    expect(streak(list)).toBe(1);
    expect(solitaireStats(list, 'draw-1/standard')).toMatchObject({ played: 3, won: 2, lost: 1 });
  });

  it('the combined streak runs over every bucket by end time', () => {
    const list = [win('a', 1), entry('b', 2, { ...base, drawMode: 3, scoring: 'vegas', moveScore: 10 }), win('c', 3)];
    expect(solitaireStats(list, 'all').currentStreak).toBe(3);
    expect(streak(list)).toBe(2);
  });
});

describe('achievements', () => {
  const entries = readEntries(FIXTURE);

  it('each unlocks once, on the first result that meets it, with that result\u2019s end time', () => {
    const byId = Object.fromEntries(solitaireAchievements(entries).map((a) => [a.id, a]));
    expect(byId['first-win']).toMatchObject({ earnedAt: 1_000, earnedBy: 's1', current: 1, target: 1 });
    expect(byId['draw-3-win']).toMatchObject({ earnedAt: 5_000, earnedBy: 's5' });
    expect(byId['no-undo-win']).toMatchObject({ earnedAt: 4_000, earnedBy: 's4' });
    expect(byId['no-hint-win']).toMatchObject({ earnedAt: 3_000, earnedBy: 's3' });
    expect(byId['quick-win']).toMatchObject({ earnedAt: 1_000, earnedBy: 's1' }); // 125 s
    expect(byId['streak-3']).toMatchObject({ earnedAt: 5_000, earnedBy: 's5', current: 3 });
    expect(byId['streak-5']).toMatchObject({ earnedAt: null, earnedBy: null, current: 3, target: 5 });
    expect(byId['streak-10']).toMatchObject({ earnedAt: null, current: 3, target: 10 });
  });

  it('replaying the same results, in any order or twice, grants nothing twice and changes no date', () => {
    const once = solitaireAchievements(entries);
    expect(solitaireAchievements([...entries, ...entries].reverse())).toEqual(once);
    expect(solitaireAchievements(readEntries([...FIXTURE, ...FIXTURE]))).toEqual(once);
  });

  it('a later win does not move an earned date; an achievement needs a win', () => {
    const later = readEntries([...FIXTURE, record('s7', 7_000, 60, { hintsUsed: 0, undosUsed: 0 })]);
    const byId = Object.fromEntries(solitaireAchievements(later).map((a) => [a.id, a]));
    expect(byId['no-undo-win']!.earnedAt).toBe(4_000);
    const losses = readEntries([record('l1', 1, 10, { ...lost, hintsUsed: 0, undosUsed: 0 })]);
    expect(solitaireAchievements(losses).every((a) => a.earnedAt === null && a.current === 0)).toBe(true);
  });

  it('under five minutes means strictly less than 300 s of active time', () => {
    const at = (ms: number) => solitaireAchievements(readEntries([{ ...record('q', 1, 0), activeMs: ms }])).find((a) => a.id === 'quick-win')!.earnedAt;
    expect(at(QUICK_WIN_MS)).toBeNull();
    expect(at(QUICK_WIN_MS - 1)).toBe(1);
  });

  it('streaks of 3, 5 and 10', () => {
    const wins = Array.from({ length: 10 }, (_, i) => record(`w${i}`, i + 1, 400, { hintsUsed: 1, undosUsed: 1 }));
    const byId = Object.fromEntries(solitaireAchievements(readEntries(wins)).map((a) => [a.id, a.earnedAt]));
    expect(byId).toMatchObject({ 'streak-3': 3, 'streak-5': 5, 'streak-10': 10 });
  });

  it('the results screen lists what this game earned', () => {
    const current: SolitaireResultEntry = { ...scoreResult({ ...base, drawMode: 3, hintsUsed: 0, undosUsed: 0 }, 60_000), sessionId: 'this-game', finishedAt: Number.MAX_SAFE_INTEGER };
    expect(achievementsEarnedBy([current], 'this-game')).toEqual(['First win', 'Three at a time', 'No going back', 'On your own', 'Quick hands']);
    expect(achievementsEarnedBy([...entries, current], 'this-game')).toEqual([]);
  });
});

describe('personal bests on the results screen (#27)', () => {
  const entries = readEntries(FIXTURE);
  const current = (seconds: number, moves: number): SolitaireResultEntry => ({ ...scoreResult({ ...base, moves, moveScore: 700 }, seconds * 1000), sessionId: 'this-game', finishedAt: 10_000 });

  it('flags a faster win and fewer moves than the bucket\u2019s best', () => {
    expect(recapResult(current(100, 90), entries)).toMatchObject({ newBest: true, previousBest: 650, newFastest: true, previousFastestMs: 125_000, newFewestMoves: true, previousFewestMoves: 100 });
  });

  it('an equal time (in whole seconds) or move count is not a new best', () => {
    expect(recapResult(current(125, 100), entries)).toMatchObject({ newFastest: false, newFewestMoves: false });
  });

  it('nothing to beat: no flag', () => {
    expect(recapResult(current(10, 10), [])).toMatchObject({ newFastest: false, newFewestMoves: false, previousFastestMs: null });
  });
});

describe('the library card line', () => {
  const settings = (values: Record<string, unknown> = {}) =>
    createGameSettings('solitaire', new InMemorySettings(Object.fromEntries(Object.entries(values).map(([k, v]) => [`game.solitaire.${k}`, v]))));

  it('best score and streak in the bucket of the next game', () => {
    expect(solitaireResultsSummary(FIXTURE, settings())).toBe('Draw 1 · Standard: best 650 · streak 2');
    expect(solitaireResultsSummary(FIXTURE, settings({ drawMode: 'draw-3', scoring: 'vegas' }))).toBe('Draw 3 · Vegas: best +208 points · streak 0');
  });

  it('nothing before the first game in that bucket, or after a reset', () => {
    expect(solitaireResultsSummary(FIXTURE, settings({ scoring: 'none' }))).toBeNull();
    expect(solitaireResultsSummary(FIXTURE, settings({ [STATS_RESET_KEY]: 6_000 }))).toBeNull();
    expect(solitaireResultsSummary([], settings())).toBeNull();
  });

  it('the module offers statistics and the card line to the host', () => {
    expect(solitaireModule.statistics).toBe(solitaireStatistics);
    expect(solitaireModule.resultsSummary).toBe(solitaireResultsSummary);
  });
});
