/**
 * The game: the board plus what the rules keep beside it (section 10 of the record):
 * the action history, the running score, `everActed` and the assist counters.
 * Immutable like the board. This is the state the SDK engine works on.
 */
import { InvalidStateError } from '@ludexa/game-sdk';
import { deal, isValidSeed } from './deal';
import { cardsOnFoundations, isWon, reduce } from './rules';
import { SolitaireSaveError, parseState, serializeBoard } from './save';
import { initialScore, nextScore, scoreToShow } from './scoring';
import type {
  MoveRecord,
  SolitaireAction,
  SolitaireErrorCode,
  SolitaireOptions,
  SolitaireResult,
  SolitaireState,
} from './types';

/** One accepted action: what was asked, what happened, and the running score before it (section 3.1). */
export interface HistoryEntry {
  readonly action: SolitaireAction;
  readonly record: MoveRecord;
  readonly scoreBefore: number;
}

export interface SolitaireGame {
  /** The current position. */
  readonly board: SolitaireState;
  /**
   * The position the history starts from: the deal, or for a game migrated from a v1
   * save the position it was saved in. Replaying `history` from it gives `board`.
   */
  readonly start: SolitaireState;
  /** Every action since `start`, oldest first. Its length is the move count (section 1). */
  readonly history: readonly HistoryEntry[];
  /**
   * The running score after the last action: Standard's move-score (floored at 0),
   * Vegas's score, 0 for None. Standard's time rules are applied on display
   * (`displayScore`), never stored.
   */
  readonly score: number;
  /** S2: at least one action was ever accepted (stays true after undo, #20). */
  readonly everActed: boolean;
  /** Hints shown (section 5.2); #21 increments it. */
  readonly hintsUsed: number;
}

/** A new game: the deal of `options` with an empty history. */
export function newGame(board: SolitaireState): SolitaireGame {
  return {
    board,
    start: board,
    history: [],
    score: initialScore(board.scoring, cardsOnFoundations(board)),
    everActed: false,
    hintsUsed: 0,
  };
}

/** D1: deal from `options.seed`, or from `rng.state()` (the session's seed) when absent. */
export function createGame(options: SolitaireOptions = {}, rng?: { state(): number }): SolitaireGame {
  const seed = options.seed ?? rng?.state();
  if (!isValidSeed(seed)) throw new RangeError('a game needs a seed from 0 to 4294967295 or an rng');
  return newGame(
    deal({
      seed,
      drawMode: options.drawMode ?? 1,
      scoring: options.scoring ?? 'standard',
      timed: options.timed ?? false,
    }),
  );
}

/** Section 1: the number of actions on the undo stack. */
export function moveCount(game: SolitaireGame): number {
  return game.history.length;
}

export type PlayResult =
  | { readonly game: SolitaireGame; readonly records: readonly MoveRecord[] }
  | { readonly error: SolitaireErrorCode };

/** Apply one action to the game: the board's `reduce`, then the history and the score. */
export function play(game: SolitaireGame, action: SolitaireAction): PlayResult {
  const r = reduce(game.board, action);
  if ('error' in r) return { error: r.error };
  const { scoring, drawMode } = game.board;
  let score = game.score;
  const entries: HistoryEntry[] = [];
  for (const record of r.events) {
    entries.push({ action, record, scoreBefore: score });
    score = nextScore(scoring, drawMode, score, record);
  }
  return {
    game: { ...game, board: r.state, history: [...game.history, ...entries], score, everActed: true },
    records: r.events,
  };
}

/**
 * The score to show now: Standard with Timed applies the time penalty and, on a win,
 * the bonus, from `activeMs` (the SDK controller's active time); Vegas is the running
 * score; None is null. Pure: the same game and time give the same number.
 */
export function displayScore(game: SolitaireGame, activeMs: number): number | null {
  return scoreToShow(game.board.scoring, game.board.timed, game.score, activeMs, isWon(game.board));
}

/**
 * The engine's result, non-null exactly when the game is won (R13; Klondike has no
 * forced loss: an abandoned game has no result). The time-dependent score is not in
 * it: the SDK stores `activeMs` beside it, and `scoreResult(result, activeMs)` gives
 * the complete result.
 */
export function gameResult(game: SolitaireGame): SolitaireResult | null {
  const b = game.board;
  if (!isWon(b)) return null;
  return {
    won: true,
    outcome: 'won',
    cardsOnFoundations: cardsOnFoundations(b),
    seed: b.seed,
    dealAlgorithm: b.dealAlgorithm,
    drawMode: b.drawMode,
    scoring: b.scoring,
    timed: b.timed,
    pass: b.pass,
    recycles: b.recycles,
    moves: moveCount(game),
    moveScore: game.score,
    hintsUsed: game.hintsUsed,
  };
}

/** The result with the active time and the final score (section 3: timed bonus included). */
export interface SolitaireScoredResult extends SolitaireResult {
  readonly activeTimeMs: number;
  /** `floor(activeTimeMs / 1000)`. */
  readonly seconds: number;
  /** Null for None. */
  readonly score: number | null;
}

/** Complete a result with the SDK's `activeMs` (`GameResultRecord.activeMs`). Pure. */
export function scoreResult(result: SolitaireResult, activeMs: number): SolitaireScoredResult {
  const activeTimeMs = Math.max(0, Math.floor(activeMs));
  return {
    ...result,
    activeTimeMs,
    seconds: Math.floor(activeTimeMs / 1000),
    score: scoreToShow(result.scoring, result.timed, result.moveScore, activeTimeMs, result.won),
  };
}

// ---------------------------------------------------------------------------
// Save format v2

/** The save format version this engine writes: v2 is the game; v1 was the bare board. */
export const SAVE_SCHEMA_VERSION = 2;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
  }
  return false;
}

/** Rebuild an action from known fields only; reduce refuses anything else. */
function readAction(v: unknown, i: number): SolitaireAction {
  if (!isObject(v)) throw new SolitaireSaveError('bad-history', `history[${i}].action is not an action`);
  if (v.type === 'draw' || v.type === 'recycle') return { type: v.type };
  if (v.type === 'flip') return { type: 'flip', column: v.column } as SolitaireAction;
  if (v.type === 'move') {
    return (v.count === undefined
      ? { type: 'move', from: v.from, to: v.to }
      : { type: 'move', from: v.from, to: v.to, count: v.count }) as SolitaireAction;
  }
  throw new SolitaireSaveError('bad-history', `history[${i}].action has an unknown type`);
}

/** A JSON-safe copy of the game (save schema v2). */
export function serializeGame(game: SolitaireGame): unknown {
  return {
    board: serializeBoard(game.board),
    start: serializeBoard(game.start),
    history: JSON.parse(JSON.stringify(game.history)) as unknown,
    score: game.score,
    everActed: game.everActed,
    hintsUsed: game.hintsUsed,
  };
}

/**
 * Parse and fully check a v2 game: both positions valid (`parseState`), the same
 * game (seed, modes), every history action legal when replayed from `start`, each
 * stored record and score equal to the replay's, the replay ending on `board`, the
 * counters sane. Throws `SolitaireSaveError`.
 */
export function parseGame(data: unknown): SolitaireGame {
  if (!isObject(data)) throw new SolitaireSaveError('not-an-object', 'the game is not an object');
  const board = parseState(data.board);
  const start = parseState(data.start);
  for (const k of ['dealAlgorithm', 'seed', 'drawMode', 'scoring', 'timed'] as const) {
    if (board[k] !== start[k]) throw new SolitaireSaveError('bad-history', `start and board differ in ${k}`);
  }
  if (!Array.isArray(data.history)) throw new SolitaireSaveError('bad-history', 'history is not an array');

  let game = newGame(start);
  data.history.forEach((entry: unknown, i: number) => {
    if (!isObject(entry)) throw new SolitaireSaveError('bad-history', `history[${i}] is not an entry`);
    const r = play(game, readAction(entry.action, i));
    if ('error' in r) throw new SolitaireSaveError('bad-history', `history[${i}] is refused on replay (${r.error})`);
    const replayed = r.game.history[r.game.history.length - 1];
    if (!same(entry.record, replayed.record)) throw new SolitaireSaveError('bad-history', `history[${i}].record differs`);
    if (entry.scoreBefore !== replayed.scoreBefore) {
      throw new SolitaireSaveError('bad-score', `history[${i}].scoreBefore differs from the replay`);
    }
    game = r.game;
  });
  if (!same(serializeBoard(game.board), serializeBoard(board))) {
    throw new SolitaireSaveError('bad-history', 'replaying the history does not give the board');
  }
  if (data.score !== game.score) throw new SolitaireSaveError('bad-score', 'score differs from the replay');
  const { everActed, hintsUsed } = data;
  if (typeof everActed !== 'boolean' || (game.history.length > 0 && !everActed)) {
    throw new SolitaireSaveError('bad-counter', 'everActed must be a boolean, true when the history is not empty');
  }
  if (typeof hintsUsed !== 'number' || !Number.isInteger(hintsUsed) || hintsUsed < 0) {
    throw new SolitaireSaveError('bad-counter', 'hintsUsed must be a non-negative integer');
  }
  return { ...game, everActed, hintsUsed };
}

/** A type guard over `parseGame`. */
export function validateGame(value: unknown): value is SolitaireGame {
  try {
    parseGame(value);
    return true;
  } catch (e) {
    if (e instanceof InvalidStateError) return false;
    throw e;
  }
}

/**
 * v1 → v2 (the SDK's `migrate`). A v1 save is a bare board: it becomes the game's
 * `start` and `board`, with no history (a v1 save never had one), the running score
 * of that position (Standard 0, Vegas from its foundations), and `everActed` true
 * unless the board is still exactly the deal of its seed.
 */
export function migrateGame(data: unknown, fromVersion: number): unknown {
  if (fromVersion !== 1) throw new SolitaireSaveError('unsupported-version', `no migration from version ${fromVersion}`);
  const board = parseState(data);
  const dealt = deal({ seed: board.seed, drawMode: board.drawMode, scoring: board.scoring, timed: board.timed });
  const game = newGame(board);
  return serializeGame({ ...game, everActed: !same(serializeBoard(dealt), serializeBoard(board)) });
}

/** Read a save of any known version (v1 is migrated); throws `SolitaireSaveError`. */
export function deserializeGame(data: unknown, saveSchemaVersion: number = SAVE_SCHEMA_VERSION): SolitaireGame {
  if (saveSchemaVersion === 1) return parseGame(migrateGame(data, 1));
  if (saveSchemaVersion !== SAVE_SCHEMA_VERSION) {
    throw new SolitaireSaveError('unsupported-version', `save schema version ${String(saveSchemaVersion)} is not supported`);
  }
  return parseGame(data);
}
