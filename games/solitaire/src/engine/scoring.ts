/**
 * Scoring, section 3 of the design record. Pure functions of the move records, the
 * modes and (for Standard with Timed) the active seconds. Nothing here reads a clock.
 */
import type { DrawMode, MoveKind, MoveRecord, ScoringMode } from './types';

/** Section 3.1. An explicit `flip` scores like an auto-flip (+5): the card was turned either way. */
const STANDARD_BASE: Record<Exclude<MoveKind, 'recycle'>, number> = {
  wasteToTableau: 5,
  wasteToFoundation: 10,
  tableauToFoundation: 10,
  foundationToTableau: -15,
  tableauToTableau: 0,
  draw: 0,
  flip: 0,
};

/** The section 3.5 `standardDelta`: the Standard delta of one action, before the floor. */
export function standardDelta(kind: MoveKind, flipped: boolean, drawMode: DrawMode, recycleNumber: number | null): number {
  const base =
    kind === 'recycle' ? (drawMode === 1 ? -100 : (recycleNumber ?? 0) >= 3 ? -20 : 0) : STANDARD_BASE[kind];
  return base + (flipped ? 5 : 0);
}

/** Section 3.3: Vegas pays 5 per card that reaches a foundation and takes 5 back per card that leaves one. */
export function vegasDelta(kind: MoveKind): number {
  if (kind === 'wasteToFoundation' || kind === 'tableauToFoundation') return 5;
  if (kind === 'foundationToTableau') return -5;
  return 0;
}

/** Section 3.3: the Vegas score of a position. */
export function vegasScore(cardsOnFoundations: number): number {
  return -52 + 5 * cardsOnFoundations;
}

/**
 * The running score before any action, from the position the history starts at:
 * Standard and None 0, Vegas `vegasScore` of that position (−52 for a fresh deal).
 */
export function initialScore(scoring: ScoringMode, cardsOnFoundations: number): number {
  return scoring === 'vegas' ? vegasScore(cardsOnFoundations) : 0;
}

/**
 * The running score after one action. Standard: `max(0, score + standardDelta)` (the
 * floor of section 3.1). Vegas: `score + vegasDelta` (no floor). None: always 0.
 */
export function nextScore(scoring: ScoringMode, drawMode: DrawMode, score: number, record: MoveRecord): number {
  if (scoring === 'standard') {
    return Math.max(0, score + standardDelta(record.kind, record.flipped !== null, drawMode, record.recycleNumber));
  }
  if (scoring === 'vegas') return score + vegasDelta(record.kind);
  return 0;
}

/** The running score after a list of records: a fold of `nextScore` from `start`. */
export function scoreOf(
  scoring: ScoringMode,
  drawMode: DrawMode,
  records: readonly MoveRecord[],
  start = initialScore(scoring, 0),
): number {
  return records.reduce((score, record) => nextScore(scoring, drawMode, score, record), start);
}

/** Section 1: `seconds = floor(activeMs / 1000)`. */
export function activeSeconds(activeMs: number): number {
  return Math.max(0, Math.floor(activeMs / 1000));
}

/** Section 3.2: −2 for each full 10 seconds. */
export function timePenalty(seconds: number): number {
  return 2 * Math.floor(seconds / 10);
}

/** Section 3.2: `floor(700000 / seconds)` on a win of at least 30 seconds, else 0. */
export function timeBonus(seconds: number, won: boolean): number {
  return won && seconds >= 30 ? Math.floor(700000 / seconds) : 0;
}

/** The section 3.5 `standardDisplay`. */
export function standardDisplay(moveScore: number, timed: boolean, seconds: number, won: boolean): number {
  if (!timed) return moveScore;
  return Math.max(0, moveScore - timePenalty(seconds)) + timeBonus(seconds, won);
}

/**
 * The score shown to the player and stored in the result: Standard with the time rules
 * when Timed, Vegas as is, None `null` (no score is shown or stored, section 3.4).
 */
export function scoreToShow(
  scoring: ScoringMode,
  timed: boolean,
  runningScore: number,
  activeMs: number,
  won: boolean,
): number | null {
  if (scoring === 'none') return null;
  if (scoring === 'vegas') return runningScore;
  return standardDisplay(runningScore, timed, activeSeconds(activeMs), won);
}
