/**
 * The result of a finished game as the results screen and statistics read it (issue
 * #24; design record sections 3 and 6). Pure: no storage, no clock.
 *
 * - `readResultRecord` turns a recorded result (the SDK's `GameResultRecord`: the
 *   engine's `SolitaireResult` plus the session's `activeMs`) into a checked
 *   `SolitaireResultEntry`, or null for anything that is not a Solitaire result.
 * - `scoreBreakdown` lists how the final score was made (section 3).
 * - `bucketOf`, `currentStreak` and `bestScore` are the S1, S7 and S8 rules the results
 *   screen needs (personal best, current streak); statistics (#27) build on them.
 * - `recapResult` puts it together for one finished game against the earlier results.
 */
import { scoreResult, type SolitaireScoredResult } from './engine/game';
import { activeSeconds, timeBonus, timePenalty } from './engine/scoring';
import type { DrawMode, ScoringMode, SolitaireResult } from './engine/types';
import { formatScore } from './format';

/** One recorded result with its time and final score (`scoreResult`) and where it came from. */
export interface SolitaireResultEntry extends SolitaireScoredResult {
  readonly sessionId: string;
  /** Epoch milliseconds: when the game ended. Results are ordered by it (S7). */
  readonly finishedAt: number;
}

/** What `readResultRecord` reads: the SDK's `GameResultRecord` fits. */
export interface ResultRecordInput {
  readonly sessionId: string;
  readonly result: unknown;
  readonly activeMs: number;
  readonly finishedAt: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** A recorded Solitaire result, checked and completed with its time and final score; null when it is not one. */
export function readResultRecord(record: ResultRecordInput): SolitaireResultEntry | null {
  const r = record.result;
  if (!isObject(r)) return null;
  if (r.outcome !== 'won' && r.outcome !== 'lost') return null;
  if (r.drawMode !== 1 && r.drawMode !== 3) return null;
  if (r.scoring !== 'standard' && r.scoring !== 'vegas' && r.scoring !== 'none') return null;
  if (typeof r.timed !== 'boolean' || typeof r.moveScore !== 'number' || !Number.isFinite(r.moveScore)) return null;
  for (const k of ['moves', 'hintsUsed', 'undosUsed', 'redosUsed', 'cardsOnFoundations', 'seed', 'pass', 'recycles'] as const) {
    if (!isCount(r[k])) return null;
  }
  if (!Number.isFinite(record.activeMs) || !Number.isFinite(record.finishedAt)) return null;
  const result: SolitaireResult = {
    won: r.outcome === 'won',
    outcome: r.outcome,
    cardsOnFoundations: r.cardsOnFoundations as number,
    seed: r.seed as number,
    dealAlgorithm: 1,
    drawMode: r.drawMode,
    scoring: r.scoring,
    timed: r.timed,
    pass: r.pass as number,
    recycles: r.recycles as number,
    moves: r.moves as number,
    moveScore: r.moveScore,
    hintsUsed: r.hintsUsed as number,
    undosUsed: r.undosUsed as number,
    redosUsed: r.redosUsed as number,
  };
  return { ...scoreResult(result, Math.max(0, record.activeMs)), sessionId: record.sessionId, finishedAt: record.finishedAt };
}

/** S1: the statistics bucket, draw mode × scoring mode, Timed its own: `draw-1/standard`, `draw-3/standard-timed`, `draw-1/vegas`. */
export type SolitaireBucket = `draw-${DrawMode}/${ScoringMode | 'standard-timed'}`;

export function bucketOf(result: Pick<SolitaireResult, 'drawMode' | 'scoring' | 'timed'>): SolitaireBucket {
  const scoring = result.scoring === 'standard' && result.timed ? 'standard-timed' : result.scoring;
  return `draw-${result.drawMode}/${scoring}`;
}

/** S7 order: by end time, then by session id (code units, not locale), so equal times still give one order on every device. */
export const byEnd = (a: SolitaireResultEntry, b: SolitaireResultEntry): number =>
  a.finishedAt - b.finishedAt || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0);

/** S7: consecutive wins at the end of `results` (any order; sorted by end time), a loss resets to 0. */
export function currentStreak(results: readonly SolitaireResultEntry[]): number {
  let streak = 0;
  for (const r of [...results].sort(byEnd)) streak = r.won ? streak + 1 : 0;
  return streak;
}

/** S8: the best score of the won games in `results`, null when none has a score (None scoring, no win). */
export function bestScore(results: readonly SolitaireResultEntry[]): number | null {
  let best: number | null = null;
  for (const r of results) if (r.won && r.score !== null && (best === null || r.score > best)) best = r.score;
  return best;
}

/** One line of the score breakdown: "Moves and cards 610", "Time penalty −24", "Time bonus +5600". */
export interface ScoreLine {
  readonly label: string;
  readonly value: number;
  /** As shown: "610", "−24", "+5600", "+208 points". */
  readonly text: string;
}

const MINUS = '\u2212';
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `${MINUS}${-n}` : '0');

/**
 * How the final score was made (section 3), empty for None. Standard: the move points,
 * then with Timed the time penalty (only what the floor let through) and, on a win, the
 * time bonus; the lines add up to `result.score`. Vegas: the start (−52) and 5 per card
 * on the foundations.
 */
export function scoreBreakdown(result: SolitaireScoredResult): ScoreLine[] {
  if (result.scoring === 'none' || result.score === null) return [];
  if (result.scoring === 'vegas') {
    const cards = result.cardsOnFoundations;
    return [
      { label: 'Start', value: -52, text: formatScore('vegas', -52) },
      { label: `${cards} card${cards === 1 ? '' : 's'} on the foundations`, value: 5 * cards, text: formatScore('vegas', 5 * cards) },
    ];
  }
  const lines: ScoreLine[] = [{ label: 'Moves and cards', value: result.moveScore, text: String(result.moveScore) }];
  if (result.timed) {
    const seconds = activeSeconds(result.activeTimeMs);
    const penalty = Math.min(result.moveScore, timePenalty(seconds)); // the floor at 0 (section 3.5)
    lines.push({ label: 'Time penalty', value: -penalty, text: signed(-penalty) });
    const bonus = timeBonus(seconds, result.won);
    if (result.won) lines.push({ label: 'Time bonus', value: bonus, text: signed(bonus) });
  }
  return lines;
}

/** What the results screen shows for one finished game. */
export interface SolitaireRecap {
  readonly result: SolitaireScoredResult;
  readonly bucket: SolitaireBucket;
  readonly breakdown: readonly ScoreLine[];
  /** The best score in this bucket before this game, or null (none yet, or None scoring). */
  readonly previousBest: number | null;
  /** This game's score beat `previousBest` (or is the first scored win in the bucket). */
  readonly newBest: boolean;
  /** S7: the current win streak in this bucket, this game included. */
  readonly streak: number;
  /** The fastest win in this bucket before this game (active ms), or null (#27). */
  readonly previousFastestMs: number | null;
  /** This won game beat `previousFastestMs` (fewer whole seconds); false when there was none to beat. */
  readonly newFastest: boolean;
  /** The fewest moves of a win in this bucket before this game, or null (#27). */
  readonly previousFewestMoves: number | null;
  /** This won game beat `previousFewestMoves`; false when there was none to beat. */
  readonly newFewestMoves: boolean;
  /** Achievements this game earned (titles; `achievementsEarnedBy`, #27). */
  readonly achievements: readonly string[];
}

/**
 * The recap of `current` against the profile's earlier results (`past`; a result of the
 * same session is ignored, so the recap is the same before and after the record is written).
 */
export function recapResult(current: SolitaireResultEntry, past: readonly SolitaireResultEntry[], achievements: readonly string[] = []): SolitaireRecap {
  const bucket = bucketOf(current);
  const earlier = past.filter((r) => r.sessionId !== current.sessionId && bucketOf(r) === bucket);
  const previousBest = bestScore(earlier);
  const newBest = current.won && current.score !== null && (previousBest === null || current.score > previousBest);
  let fastest: SolitaireResultEntry | null = null;
  let previousFewestMoves: number | null = null;
  for (const r of earlier) {
    if (!r.won) continue;
    if (fastest === null || r.seconds < fastest.seconds) fastest = r;
    if (previousFewestMoves === null || r.moves < previousFewestMoves) previousFewestMoves = r.moves;
  }
  return {
    result: current,
    bucket,
    breakdown: scoreBreakdown(current),
    previousBest,
    newBest,
    streak: currentStreak([...earlier, current]),
    previousFastestMs: fastest?.activeTimeMs ?? null,
    newFastest: current.won && fastest !== null && current.seconds < fastest.seconds,
    previousFewestMoves,
    newFewestMoves: current.won && previousFewestMoves !== null && current.moves < previousFewestMoves,
    achievements,
  };
}
