import { deal, isValidSeed } from './deal';
import { cardsOnFoundations, isWon, reduce } from './rules';
import { SAVE_SCHEMA_VERSION, deserialize, serialize, validate } from './save';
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

/** The part of the SDK's `Rng` that `create` uses (structural; the SDK is not imported). */
export interface SeedSource {
  int(maxExclusive: number): number;
}

/**
 * D1: the deal depends on the seed alone. `options.seed` wins; without one, a seed is
 * taken from `rng`, so the SDK can still pass its own RNG.
 */
export function create(options: SolitaireOptions = {}, rng?: SeedSource): SolitaireState {
  const seed = options.seed ?? rng?.int(0x100000000);
  if (!isValidSeed(seed)) throw new RangeError('create needs a seed from 0 to 4294967295 or an rng');
  return deal({
    seed,
    drawMode: options.drawMode ?? 1,
    scoring: options.scoring ?? 'standard',
    timed: options.timed ?? false,
  });
}

export function getResult(state: SolitaireState): SolitaireResult {
  return {
    won: isWon(state),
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
 * The engine object. Its shape matches the game SDK's
 * `GameEngine<SolitaireState, SolitaireAction, SolitaireOptions, SolitaireResult>`
 * structurally, so wiring it into the SDK is a one-line adapter.
 */
export const solitaireEngine = {
  id: 'solitaire',
  saveSchemaVersion: SAVE_SCHEMA_VERSION,
  create,
  reduce: (state: SolitaireState, action: SolitaireAction) => reduce(state, action),
  validate,
  serialize,
  deserialize,
  getResult,
  isFinished: isWon,
} as const;
