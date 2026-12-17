import { deal, isValidSeed } from './deal';
import { isWon } from './rules';
import {
  type SolitaireGame,
  type SolitaireGameAction,
  SAVE_SCHEMA_VERSION,
  createGame,
  deserializeGame,
  gameResult,
  migrateGame,
  play,
  serializeGame,
  validateGame,
} from './game';
import type { GameEngine, GameEvent, ReduceResult as SdkReduceResult, Rng } from '@ludexa/game-sdk';
import type { SolitaireOptions, SolitaireResult, SolitaireState } from './types';

export * from './types';
export { SUITS, RANKS, FOUNDATION_IDS, TABLEAU_IDS, PILE_IDS, cardCode, isRed, buildsOn, isRun } from './cards';
export { mulberry32 } from './rng';
export { deal, shuffledDeck, isValidSeed } from './deal';
export type { DealOptions } from './deal';
export {
  reduce,
  legalMoves,
  isWon,
  cardsOnFoundations,
  maxPasses,
  passesLeft,
  moveError,
  recycleError,
  fitsFoundation,
  fitsTableau,
} from './rules';
export { BOARD_SCHEMA_VERSION, SolitaireSaveError, parseState, validate, serializeBoard, deserializeBoard } from './save';
export {
  SAVE_SCHEMA_VERSION,
  newGame,
  createGame,
  gameFromBoard,
  gameOptions,
  restartDeal,
  lastAction,
  canUndo,
  canRedo,
  needsConfirmation,
  attemptOutcomeOnAbandon,
  abandonResult,
  play,
  moveCount,
  displayScore,
  gameResult,
  scoreResult,
  serializeGame,
  deserializeGame,
  parseGame,
  validateGame,
  migrateGame,
  saveShapeVersion,
} from './game';
export type { SolitaireGame, SolitaireGameAction, UndoRedoAction, HintShownAction, HistoryEntry, PlayResult, SolitaireScoredResult } from './game';
export {
  standardDelta,
  vegasDelta,
  vegasScore,
  initialScore,
  nextScore,
  scoreOf,
  activeSeconds,
  timePenalty,
  timeBonus,
  standardDisplay,
  scoreToShow,
} from './scoring';
export type { SaveErrorCode } from './save';
export { canAutoFinish, autoFinishAction, autoFinishActions, finishFrames, finishGame } from './finish';

/**
 * D1: the deal depends on the seed alone. `options.seed` wins; without one the seed is
 * `rng.state()`. The session controller passes `createRng(seed)` fresh, whose state is
 * that seed, so the deal's seed is the session's seed ("Deal 123456789"). The deal
 * itself uses the engine's own mulberry32 and Fisher–Yates (D3, D4), never the RNG.
 */
export function create(options: SolitaireOptions = {}, rng?: Pick<Rng, 'state'>): SolitaireState {
  const seed = options.seed ?? rng?.state();
  if (!isValidSeed(seed)) throw new RangeError('create needs a seed from 0 to 4294967295 or an rng');
  return deal({
    seed,
    drawMode: options.drawMode ?? 1,
    scoring: options.scoring ?? 'standard',
    timed: options.timed ?? false,
  });
}

/** `getResult` of the SDK engine (`gameResult`): null until the game is won. */
export const getResult = gameResult;
/** The SDK engine's `serialize` / `deserialize`: the game, save schema v2 (v1 is migrated). */
export const serialize = serializeGame;
export const deserialize = deserializeGame;

/**
 * `play` for the SDK: each `MoveRecord` becomes a `GameEvent` whose `type` is the
 * record's `kind` (for a sound or an animation) and whose `payload` is the record.
 */
export function reduceForSdk(game: SolitaireGame, action: SolitaireGameAction): SdkReduceResult<SolitaireGame> {
  const r = play(game, action);
  if ('error' in r) return r;
  if (r.undone) return { state: r.game, events: [{ type: 'undo', payload: r.undone }] };
  if (r.hinted) return { state: r.game, events: [{ type: 'hint', payload: { hintsUsed: r.game.hintsUsed } }] };
  const events = r.records.map((record): GameEvent => ({ type: record.kind, payload: record }));
  return { state: r.game, events: r.redone ? [{ type: 'redo', payload: r.records[0] }, ...events] : events };
}

/** The SDK engine: `GameEngine<SolitaireGame, SolitaireGameAction, SolitaireOptions, SolitaireResult>`. */
export const solitaireEngine: GameEngine<SolitaireGame, SolitaireGameAction, SolitaireOptions, SolitaireResult> = {
  create: createGame,
  reduce: reduceForSdk,
  validate: validateGame,
  serialize: serializeGame,
  deserialize: deserializeGame,
  getResult: gameResult,
  isFinished: (game) => isWon(game.board),
  migrate: migrateGame,
};

export { SAVE_SCHEMA_VERSION as SOLITAIRE_SAVE_SCHEMA_VERSION };
