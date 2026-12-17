/**
 * Hints (issue #21): the ranked list of section 5.2, the pointless moves of 5.1 and
 * "No more useful moves" of 5.3 of `docs/decisions/solitaire.md`. Pure and local:
 * no AI, no network, no randomness, and no state is ever changed.
 */
export type { Hint, HintOptions, HintRank, PointlessReason } from './types';
export { rankHints } from './rank';
export { isPointless, pointlessReason } from './pointless';
export { noUsefulMoves, drawingCanHelp } from './no-moves';
export { nextHintIndex } from './cycle';
export { hintText, cardName } from './text';
