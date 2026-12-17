/**
 * The game: the board plus what the rules keep beside it (section 10 of the record):
 * the undo stack (history), the redo stack, the running score, `everActed` and the
 * assist counters. Immutable like the board. This is the state the SDK engine works on.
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

/** R15: undo and redo. They are not actions: they never enter the history. */
export type UndoRedoAction = { readonly type: 'undo' } | { readonly type: 'redo' };

/**
 * Section 5.2: a hint was shown. Not an action either: it never enters the history,
 * never touches the board, the score, the redo stack or `everActed`; it only adds 1 to
 * `hintsUsed` (the view dispatches it each time it shows a hint, #23).
 */
export type HintShownAction = { readonly type: 'hint' };

/** What the SDK engine accepts: a board action, an undo, a redo or a hint shown. */
export type SolitaireGameAction = SolitaireAction | UndoRedoAction | HintShownAction;

export interface SolitaireGame {
  /** The current position. */
  readonly board: SolitaireState;
  /**
   * The position the history starts from: the deal, or for a game migrated from a v1
   * save the position it was saved in. Replaying `history` from it gives `board`.
   */
  readonly start: SolitaireState;
  /** The undo stack: every action since `start`, oldest first. Its length is the move count (section 1). */
  readonly history: readonly HistoryEntry[];
  /**
   * The redo stack: undone actions, the next one to redo last. Replaying them from
   * `board`, last first, gives back the position before the undos. A new action clears it.
   */
  readonly redo: readonly HistoryEntry[];
  /**
   * The running score after the last action: Standard's move-score (floored at 0),
   * Vegas's score, 0 for None. Standard's time rules are applied on display
   * (`displayScore`), never stored.
   */
  readonly score: number;
  /** S2: at least one action was ever accepted (stays true after undo). */
  readonly everActed: boolean;
  /** Hints shown (section 5.2): each `{ type: 'hint' }` adds 1 (#23). */
  readonly hintsUsed: number;
  /** S9: undos and redos used, for achievements only. */
  readonly undosUsed: number;
  readonly redosUsed: number;
}

/** A game that starts at `board`, with empty stacks. */
export function gameFromBoard(board: SolitaireState): SolitaireGame {
  return {
    board,
    start: board,
    history: [],
    redo: [],
    score: initialScore(board.scoring, cardsOnFoundations(board)),
    everActed: false,
    hintsUsed: 0,
    undosUsed: 0,
    redosUsed: 0,
  };
}

/** D1: deal from `options.seed`, or from `rng.state()` (the session's seed) when absent. */
export function createGame(options: SolitaireOptions = {}, rng?: { state(): number }): SolitaireGame {
  const seed = options.seed ?? rng?.state();
  if (!isValidSeed(seed)) throw new RangeError('a game needs a seed from 0 to 4294967295 or an rng');
  return gameFromBoard(
    deal({
      seed,
      drawMode: options.drawMode ?? 1,
      scoring: options.scoring ?? 'standard',
      timed: options.timed ?? false,
    }),
  );
}

/** New game: a fresh deal of `options` (the seed is chosen by the caller, D1). Same as `createGame`. */
export const newGame = createGame;

/** The options a game was dealt with (seed and modes, R14). */
export function gameOptions(game: SolitaireGame): Required<SolitaireOptions> {
  const { seed, drawMode, scoring, timed } = game.board;
  return { seed, drawMode, scoring, timed };
}

/** Restart this deal (S6): a fresh game from the same seed and modes, nothing carried over. */
export function restartDeal(game: SolitaireGame): SolitaireGame {
  return createGame(gameOptions(game));
}

/** Section 1: the number of actions on the undo stack. */
export function moveCount(game: SolitaireGame): number {
  return game.history.length;
}

/** The last action still on the undo stack (after an undo: the one before the undone one). */
export function lastAction(game: SolitaireGame): SolitaireAction | undefined {
  return game.history.at(-1)?.action;
}

export function canUndo(game: SolitaireGame): boolean {
  return game.history.length > 0;
}

export function canRedo(game: SolitaireGame): boolean {
  return game.redo.length > 0;
}

/** New game or restart asks first only when the current game was played (S2, S4, S6). */
export function needsConfirmation(game: SolitaireGame): boolean {
  return game.everActed;
}

/**
 * How the current attempt counts when the player starts a new game, restarts the deal
 * or deletes the save (S4–S6): a played game that is not won is lost; an unplayed one
 * is not counted (null); a won one was already recorded at the win (null).
 */
export function attemptOutcomeOnAbandon(game: SolitaireGame): 'lost' | null {
  return game.everActed && !isWon(game.board) ? 'lost' : null;
}

export type PlayResult =
  | {
      readonly game: SolitaireGame;
      /** The records of a new action or a redo; empty for an undo. */
      readonly records: readonly MoveRecord[];
      /** The record an undo took back. */
      readonly undone?: MoveRecord;
      /** True for a redo. */
      readonly redone?: boolean;
      /** True for a hint shown (`hintsUsed` + 1, nothing else changed). */
      readonly hinted?: boolean;
    }
  | { readonly error: SolitaireErrorCode };

/** Apply a board action to the game: `reduce`, then the history and the score. Leaves `redo` alone. */
function apply(game: SolitaireGame, action: SolitaireAction): { game: SolitaireGame; records: readonly MoveRecord[] } | { error: SolitaireErrorCode } {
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

/** The board after replaying the first `n` history entries from `start`. */
function boardAfter(game: SolitaireGame, n: number): SolitaireState {
  let board = game.start;
  for (let i = 0; i < n; i++) {
    const r = reduce(board, game.history[i]!.action);
    if ('error' in r) throw new InvalidStateError(`history[${i}] cannot be replayed`, 'solitaire');
    board = r.state;
  }
  return board;
}

/**
 * Apply an action to the game. A board action is recorded and clears the redo stack.
 * `undo` takes back the last action exactly (R15: board, waste fan, pass, score from
 * `scoreBefore`, no penalty); `redo` replays the last undone one; `hint` only counts a
 * hint shown (`hintsUsed` + 1; the board object is the same). Refusals: the board's
 * codes, `nothing-to-undo`, `nothing-to-redo`. The game passed in is never changed.
 */
export function play(game: SolitaireGame, action: SolitaireGameAction): PlayResult {
  if (typeof action === 'object' && action !== null && action.type === 'hint') {
    // The board object is kept as is, so a view keyed on it keeps showing the hint.
    return { game: { ...game, hintsUsed: game.hintsUsed + 1 }, records: [], hinted: true };
  }
  if (typeof action === 'object' && action !== null && action.type === 'undo') {
    const last = game.history.at(-1);
    if (!last) return { error: 'nothing-to-undo' };
    const history = game.history.slice(0, -1);
    const board = boardAfter(game, history.length);
    return {
      game: {
        ...game,
        board,
        history,
        redo: [...game.redo, last],
        score: last.scoreBefore,
        undosUsed: game.undosUsed + 1,
      },
      records: [],
      undone: last.record,
    };
  }
  if (typeof action === 'object' && action !== null && action.type === 'redo') {
    const next = game.redo.at(-1);
    if (!next) return { error: 'nothing-to-redo' };
    const r = apply(game, next.action);
    if ('error' in r) return r; // cannot happen for a game the engine built; refused all the same
    return {
      game: { ...r.game, redo: game.redo.slice(0, -1), redosUsed: game.redosUsed + 1 },
      records: r.records,
      redone: true,
    };
  }
  const r = apply(game, action as SolitaireAction);
  if ('error' in r) return r;
  return { game: { ...r.game, redo: [] }, records: r.records };
}

/**
 * The score to show now: Standard with Timed applies the time penalty and, on a win,
 * the bonus, from `activeMs` (the SDK controller's active time); Vegas is the running
 * score; None is null. Pure: the same game and time give the same number.
 */
export function displayScore(game: SolitaireGame, activeMs: number): number | null {
  return scoreToShow(game.board.scoring, game.board.timed, game.score, activeMs, isWon(game.board));
}

function resultOf(game: SolitaireGame, outcome: 'won' | 'lost'): SolitaireResult {
  const b = game.board;
  return {
    won: outcome === 'won',
    outcome,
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
    undosUsed: game.undosUsed,
    redosUsed: game.redosUsed,
  };
}

/**
 * The engine's result, non-null exactly when the game is won (R13; Klondike has no
 * forced loss). The time-dependent score is not in it: the SDK stores `activeMs`
 * beside it, and `scoreResult(result, activeMs)` gives the complete result.
 */
export function gameResult(game: SolitaireGame): SolitaireResult | null {
  return isWon(game.board) ? resultOf(game, 'won') : null;
}

/**
 * The result of a played attempt the player ends without a win (new game, restart,
 * deleted save: S4–S6), or null when it does not count (`attemptOutcomeOnAbandon`).
 * The SDK's `abandon()` records no result, so the app records this one itself.
 */
export function abandonResult(game: SolitaireGame): SolitaireResult | null {
  return attemptOutcomeOnAbandon(game) === 'lost' ? resultOf(game, 'lost') : null;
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
// Save format v3 (v2 had no redo stack and no undo/redo counters; v1 was the bare board)

/** The save format version this engine writes. */
export const SAVE_SCHEMA_VERSION = 3;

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
function readAction(v: unknown, where: string): SolitaireAction {
  if (!isObject(v)) throw new SolitaireSaveError('bad-history', `${where}.action is not an action`);
  if (v.type === 'draw' || v.type === 'recycle') return { type: v.type };
  if (v.type === 'flip') return { type: 'flip', column: v.column } as SolitaireAction;
  if (v.type === 'move') {
    return (v.count === undefined
      ? { type: 'move', from: v.from, to: v.to }
      : { type: 'move', from: v.from, to: v.to, count: v.count }) as SolitaireAction;
  }
  throw new SolitaireSaveError('bad-history', `${where}.action has an unknown type`);
}

/** Replay one stored entry on `game` and check it matches what the replay produced. */
function replayEntry(game: SolitaireGame, entry: unknown, where: string): SolitaireGame {
  if (!isObject(entry)) throw new SolitaireSaveError('bad-history', `${where} is not an entry`);
  const r = apply(game, readAction(entry.action, where));
  if ('error' in r) throw new SolitaireSaveError('bad-history', `${where} is refused on replay (${r.error})`);
  const replayed = r.game.history[r.game.history.length - 1];
  if (!same(entry.record, replayed!.record)) throw new SolitaireSaveError('bad-history', `${where}.record differs`);
  if (entry.scoreBefore !== replayed!.scoreBefore) {
    throw new SolitaireSaveError('bad-score', `${where}.scoreBefore differs from the replay`);
  }
  return r.game;
}

function readCounter(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    throw new SolitaireSaveError('bad-counter', `${name} must be a non-negative integer`);
  }
  return v;
}

/** A JSON-safe copy of the game (save schema v3). */
export function serializeGame(game: SolitaireGame): unknown {
  return {
    board: serializeBoard(game.board),
    start: serializeBoard(game.start),
    history: JSON.parse(JSON.stringify(game.history)) as unknown,
    redo: JSON.parse(JSON.stringify(game.redo)) as unknown,
    score: game.score,
    everActed: game.everActed,
    hintsUsed: game.hintsUsed,
    undosUsed: game.undosUsed,
    redosUsed: game.redosUsed,
  };
}

/**
 * Parse and fully check a v3 game: both positions valid (`parseState`), the same game
 * (seed, modes), every history action legal when replayed from `start` with its stored
 * record and score equal to the replay's, the replay ending on `board` with the stored
 * score, every redo entry legal when replayed from `board` (last first), the counters
 * sane. Throws `SolitaireSaveError`.
 */
export function parseGame(data: unknown): SolitaireGame {
  if (!isObject(data)) throw new SolitaireSaveError('not-an-object', 'the game is not an object');
  const board = parseState(data.board);
  const start = parseState(data.start);
  for (const k of ['dealAlgorithm', 'seed', 'drawMode', 'scoring', 'timed'] as const) {
    if (board[k] !== start[k]) throw new SolitaireSaveError('bad-history', `start and board differ in ${k}`);
  }
  if (!Array.isArray(data.history)) throw new SolitaireSaveError('bad-history', 'history is not an array');
  if (!Array.isArray(data.redo)) throw new SolitaireSaveError('bad-history', 'redo is not an array');

  let game = gameFromBoard(start);
  data.history.forEach((entry: unknown, i: number) => {
    game = replayEntry(game, entry, `history[${i}]`);
  });
  if (!same(serializeBoard(game.board), serializeBoard(board))) {
    throw new SolitaireSaveError('bad-history', 'replaying the history does not give the board');
  }
  if (data.score !== game.score) throw new SolitaireSaveError('bad-score', 'score differs from the replay');
  const atBoard = game;

  // The redo stack must replay from the board, next entry (the last) first.
  let ahead = game;
  for (let i = data.redo.length - 1; i >= 0; i--) ahead = replayEntry(ahead, data.redo[i], `redo[${i}]`);
  const redo = ahead.history.slice(atBoard.history.length).reverse();

  const { everActed } = data;
  if (typeof everActed !== 'boolean' || (atBoard.history.length + redo.length > 0 && !everActed)) {
    throw new SolitaireSaveError('bad-counter', 'everActed must be a boolean, true when a stack is not empty');
  }
  return {
    ...atBoard,
    redo,
    everActed,
    hintsUsed: readCounter(data.hintsUsed, 'hintsUsed'),
    undosUsed: readCounter(data.undosUsed, 'undosUsed'),
    redosUsed: readCounter(data.redosUsed, 'redosUsed'),
  };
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
 * The SDK's `migrate`, to the current version (v3):
 * - v1 → v2: a v1 save is a bare board. It becomes the game's `start` and `board`, with
 *   no history, the running score of that position (Standard 0, Vegas from its
 *   foundations), and `everActed` true unless the board is still the deal of its seed.
 * - v2 → v3: an empty redo stack, `undosUsed` and `redosUsed` 0 (v2 had no undo).
 */
export function migrateGame(data: unknown, fromVersion: number): unknown {
  if (fromVersion === 1) {
    const board = parseState(data);
    const dealt = deal({ seed: board.seed, drawMode: board.drawMode, scoring: board.scoring, timed: board.timed });
    const game = gameFromBoard(board);
    return serializeGame({ ...game, everActed: !same(serializeBoard(dealt), serializeBoard(board)) });
  }
  if (fromVersion === 2) {
    if (!isObject(data)) throw new SolitaireSaveError('not-an-object', 'the game is not an object');
    return { ...data, redo: [], undosUsed: 0, redosUsed: 0 };
  }
  throw new SolitaireSaveError('unsupported-version', `no migration from version ${fromVersion}`);
}

/**
 * The schema version a payload is shaped like: v3 has `board`, `history` and `redo`; v2
 * has `board` and `history` but no `redo`; v1 is a bare board (`stock`, `tableau`).
 * Null when it is none of them.
 */
export function saveShapeVersion(data: unknown): 1 | 2 | 3 | null {
  if (!isObject(data)) return null;
  if ('board' in data && 'history' in data) return 'redo' in data ? 3 : 2;
  if ('stock' in data && 'tableau' in data) return 1;
  return null;
}

/**
 * Read a save of any known version (v1 and v2 are migrated); throws `SolitaireSaveError`.
 *
 * A version newer than this engine's is refused. A save whose label is older than its
 * shape (a migrated save written back in v3 by a store that kept the old label) is read
 * as the newer shape: the label is only ever raised, never lowered, and the full checks
 * still run, so a mislabelled save loads instead of being set aside.
 */
export function deserializeGame(data: unknown, saveSchemaVersion: number = SAVE_SCHEMA_VERSION): SolitaireGame {
  if (saveSchemaVersion !== 1 && saveSchemaVersion !== 2 && saveSchemaVersion !== SAVE_SCHEMA_VERSION) {
    throw new SolitaireSaveError('unsupported-version', `save schema version ${String(saveSchemaVersion)} is not supported`);
  }
  const shape = saveShapeVersion(data);
  const version = shape !== null && shape > saveSchemaVersion ? shape : saveSchemaVersion;
  if (version === 1 || version === 2) return parseGame(migrateGame(data, version));
  return parseGame(data);
}
