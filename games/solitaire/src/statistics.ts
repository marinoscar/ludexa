/**
 * Solitaire statistics (issue #27; design record section 6). Pure: every number is
 * derived from the immutable result records (S10), so it is the same after a relaunch,
 * an import or a backup sync, and importing the same results again changes nothing.
 *
 * - `readEntries` reads the recorded results, drops what is not a Solitaire result and
 *   keeps one result per session (S3), ordered by end time (S7).
 * - `solitaireStats(entries, filter)` is S8 for one bucket (S1) or combined (`'all'`).
 * - `solitaireStatistics(records, resetAt)` is the SDK's `GameModule.statistics`: every
 *   group as text, and the achievements (`achievements.ts`).
 * - `solitaireResultsSummary(records, settings)` is the library card's line.
 */
import { sinceReset, statsResetAt, type GameSettings, type GameStatistics, type StatFigure, type StatGroup } from '@ludexa/game-sdk';
import type { ScoringMode } from './engine/types';
import { formatScore, formatTime } from './format';
import { solitaireAchievements } from './achievements';
import { bucketOf, byEnd, readResultRecord, type ResultRecordInput, type SolitaireBucket, type SolitaireResultEntry } from './results';
import { nextGame, readPreferences } from './settings';

/** S1: the eight buckets, in the order the statistics page lists them. */
export const SOLITAIRE_BUCKETS: readonly SolitaireBucket[] = [
  'draw-1/standard',
  'draw-1/standard-timed',
  'draw-1/vegas',
  'draw-1/none',
  'draw-3/standard',
  'draw-3/standard-timed',
  'draw-3/vegas',
  'draw-3/none',
];

/** A statistics filter: one bucket, or every result (`'all'`, combined). */
export type StatsFilter = SolitaireBucket | 'all';

const SCORING_LABELS: Record<ScoringMode | 'standard-timed', string> = {
  standard: 'Standard',
  'standard-timed': 'Standard, timed',
  vegas: 'Vegas',
  none: 'No score',
};

/** "All modes", "Draw 1 · Standard", "Draw 3 · Standard, timed", "Draw 1 · No score". */
export function bucketLabel(filter: StatsFilter): string {
  if (filter === 'all') return 'All modes';
  const [draw, scoring] = filter.split('/') as [string, ScoringMode | 'standard-timed'];
  return `Draw ${draw.slice('draw-'.length)} · ${SCORING_LABELS[scoring]}`;
}

/** The scoring of a bucket (for showing its best score). */
function scoringOf(bucket: SolitaireBucket): ScoringMode {
  const scoring = bucket.split('/')[1]!;
  return scoring === 'standard-timed' ? 'standard' : (scoring as ScoringMode);
}

/**
 * One result per session (S3: recorded once; a second copy, from an import or a sync,
 * counts once), the earliest-ended copy kept, ordered by end time.
 */
export function uniqueEntries(entries: readonly SolitaireResultEntry[]): SolitaireResultEntry[] {
  const bySession = new Map<string, SolitaireResultEntry>();
  for (const e of [...entries].sort(byEnd)) if (!bySession.has(e.sessionId)) bySession.set(e.sessionId, e);
  return [...bySession.values()].sort(byEnd);
}

/** The Solitaire results among recorded results (the SDK's `GameResultRecord` fits), one per session, by end time. */
export function readEntries(records: readonly ResultRecordInput[]): SolitaireResultEntry[] {
  const entries: SolitaireResultEntry[] = [];
  for (const record of records) {
    const entry = readResultRecord(record);
    if (entry) entries.push(entry);
  }
  return uniqueEntries(entries);
}

/** S8 for one filter. Times are active milliseconds. */
export interface SolitaireStats {
  readonly played: number;
  readonly won: number;
  readonly lost: number;
  /** Whole percent, rounded half up; null when none played. */
  readonly winRate: number | null;
  readonly currentStreak: number;
  readonly bestStreak: number;
  /** The highest score of a won game; null combined (scores of different modes do not compare), with None, or with no scored win. */
  readonly bestScore: number | null;
  /** The fewest active milliseconds of a win, compared in whole seconds (S8). */
  readonly fastestWinMs: number | null;
  readonly fewestMoves: number | null;
  /** The mean active time of the played games, rounded down to a millisecond; null when none played. */
  readonly averageMs: number | null;
  readonly totalMs: number;
}

/** S8: won / played as a whole percent, rounded half up (integer arithmetic); null for 0 played. */
export function winRatePercent(won: number, played: number): number | null {
  if (played <= 0) return null;
  return Math.floor((200 * won + played) / (2 * played));
}

/** S7, S8: the statistics of `entries` (any order, any duplicates) for one bucket or combined. */
export function solitaireStats(entries: readonly SolitaireResultEntry[], filter: StatsFilter = 'all'): SolitaireStats {
  const list = uniqueEntries(entries).filter((e) => filter === 'all' || bucketOf(e) === filter);
  let won = 0;
  let streak = 0;
  let bestStreak = 0;
  let bestScore: number | null = null;
  let fastest: SolitaireResultEntry | null = null;
  let fewestMoves: number | null = null;
  let totalMs = 0;
  for (const e of list) {
    totalMs += e.activeTimeMs;
    if (!e.won) {
      streak = 0;
      continue;
    }
    won += 1;
    streak += 1;
    bestStreak = Math.max(bestStreak, streak);
    if (e.score !== null && (bestScore === null || e.score > bestScore)) bestScore = e.score;
    if (fastest === null || e.seconds < fastest.seconds) fastest = e;
    if (fewestMoves === null || e.moves < fewestMoves) fewestMoves = e.moves;
  }
  const played = list.length;
  return {
    played,
    won,
    lost: played - won,
    winRate: winRatePercent(won, played),
    currentStreak: streak,
    bestStreak,
    bestScore: filter === 'all' || scoringOf(filter) === 'none' ? null : bestScore,
    fastestWinMs: fastest?.activeTimeMs ?? null,
    fewestMoves,
    averageMs: played === 0 ? null : Math.floor(totalMs / played),
    totalMs,
  };
}

const NONE = '\u2014';

/** The figures of one group as the statistics page shows them. */
export function statFigures(stats: SolitaireStats, filter: StatsFilter): StatFigure[] {
  const figures: StatFigure[] = [
    { id: 'played', label: 'Played', value: String(stats.played) },
    { id: 'won', label: 'Won', value: String(stats.won) },
    { id: 'lost', label: 'Lost', value: String(stats.lost) },
    { id: 'win-rate', label: 'Win rate', value: stats.winRate === null ? NONE : `${stats.winRate}%` },
    { id: 'current-streak', label: 'Current streak', value: String(stats.currentStreak) },
    { id: 'best-streak', label: 'Best streak', value: String(stats.bestStreak) },
  ];
  if (filter !== 'all' && scoringOf(filter) !== 'none') {
    figures.push({ id: 'best-score', label: 'Best score', value: stats.bestScore === null ? NONE : formatScore(scoringOf(filter), stats.bestScore) });
  }
  figures.push(
    { id: 'fastest-win', label: 'Fastest win', value: stats.fastestWinMs === null ? NONE : formatTime(stats.fastestWinMs) },
    { id: 'fewest-moves', label: 'Fewest moves to win', value: stats.fewestMoves === null ? NONE : String(stats.fewestMoves) },
    { id: 'average-time', label: 'Average time', value: stats.averageMs === null ? NONE : formatTime(stats.averageMs) },
    { id: 'total-time', label: 'Total play time', value: formatTime(stats.totalMs) },
  );
  return figures;
}

/**
 * The SDK's `GameModule.statistics`: the combined group, then the eight buckets, counting
 * the results after `resetAt`; the achievements count every result (a reset keeps them).
 */
export function solitaireStatistics(records: readonly ResultRecordInput[], resetAt: number | null): GameStatistics {
  const all = readEntries(records);
  const counted = sinceReset(all, resetAt);
  const groups: StatGroup[] = (['all', ...SOLITAIRE_BUCKETS] as const).map((filter) => {
    const stats = solitaireStats(counted, filter);
    return { id: filter, label: bucketLabel(filter), played: stats.played, figures: statFigures(stats, filter) };
  });
  const achievements = solitaireAchievements(all).map(({ earnedBy: _earnedBy, ...status }) => status);
  return { groups, achievements };
}

/**
 * The library card's line (#27): the best score and the current streak in the bucket the
 * next game would be dealt in (the player's settings), since the last reset. Null before
 * the first counted game in that bucket.
 */
export function solitaireResultsSummary(records: readonly ResultRecordInput[], settings: Pick<GameSettings, 'get'>): string | null {
  const next = nextGame(readPreferences(settings));
  const bucket = bucketOf(next);
  const stats = solitaireStats(sinceReset(readEntries(records), statsResetAt(settings)), bucket);
  if (stats.played === 0) return null;
  const parts: string[] = [];
  if (stats.bestScore !== null) parts.push(`best ${formatScore(next.scoring, stats.bestScore)}`);
  parts.push(`streak ${stats.currentStreak}`);
  return `${bucketLabel(bucket)}: ${parts.join(' · ')}`;
}
