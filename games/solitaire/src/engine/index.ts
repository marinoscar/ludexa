import { deal, isValidSeed } from './deal';
import { cardsOnFoundations, isWon, reduce } from './rules';
import { SAVE_SCHEMA_VERSION, deserialize, serialize, validate } from './save';
import type { GameEngine, GameEvent, ReduceResult as SdkReduceResult, Rng } from '@ludexa/game-sdk';
import type { SolitaireAction, SolitaireOptions, SolitaireResult, SolitaireState } from './types';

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
export { SAVE_SCHEMA_VERSION, SolitaireSaveError, parseState, validate, serialize, deserialize } from './save';
export type { SaveErrorCode } from './save';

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

/** The result of a won game; null while the game is not won (Klondike has no forced loss, R13). */
export function getResult(state: SolitaireState): SolitaireResult | null {
  if (!isWon(state)) return null;
  return {
    won: true,
    cardsOnFoundations: cardsOnFoundations(state),
    seed: state.seed,
    dealAlgorithm: state.dealAlgorithm,
    drawMode: state.drawMode,
    scoring: state.scoring,
    timed: state.timed,
    pass: state.pass,
    recycles: state.recycles,
  };
}

/**
 * `reduce` for the SDK: each `MoveRecord` becomes a `GameEvent` whose `type` is the
 * record's `kind` (for a sound or an animation) and whose `payload` is the record.
 */
export function reduceForSdk(state: SolitaireState, action: SolitaireAction): SdkReduceResult<SolitaireState> {
  const r = reduce(state, action);
  if ('error' in r) return r;
  return { state: r.state, events: r.events.map((record): GameEvent => ({ type: record.kind, payload: record })) };
}

/** The SDK engine: `GameEngine<SolitaireState, SolitaireAction, SolitaireOptions, SolitaireResult>`. */
export const solitaireEngine: GameEngine<SolitaireState, SolitaireAction, SolitaireOptions, SolitaireResult> = {
  create,
  reduce: reduceForSdk,
  validate,
  serialize,
  deserialize,
  getResult,
  isFinished: isWon,
};

export { SAVE_SCHEMA_VERSION as SOLITAIRE_SAVE_SCHEMA_VERSION };
