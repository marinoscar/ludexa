/** Section 5.3 of the design record: "No more useful moves". */
import { TABLEAU_IDS, FOUNDATION_IDS } from '../engine/cards';
import { isWon, legalMoves, moveError, passesLeft, recycleError, reduce } from '../engine/rules';
import type { SolitaireState } from '../engine/types';
import { classify } from './classify';
import type { HintOptions } from './types';

const TARGETS = [...FOUNDATION_IDS, ...TABLEAU_IDS];

function wasteTopPlays(state: SolitaireState): boolean {
  if (state.waste.length === 0) return false;
  return TARGETS.some((to) => moveError(state, 'waste', to) === null);
}

/**
 * Condition 2 of 5.3, negated: simulate draws and recycles, with no card move, through
 * the passes left, and report whether any waste top reached has a legal move to a
 * foundation or the tableau. Pure: each step is a `reduce` on an immutable state.
 *
 * Bound: one recycle is simulated at most. After draining the stock, recycling and
 * draining it again, the waste is exactly what it was after the first drain (a recycle
 * reverses the waste into the stock; drawing reverses it back, in groups of `drawMode`),
 * so any further pass shows the same waste tops again. That is the record's "one full
 * cycle of stock plus waste" for unlimited passes, and gives the same answer as
 * simulating every pass left when passes are limited.
 */
export function drawingCanHelp(state: SolitaireState): boolean {
  let s = state;
  let recycles = Math.min(1, passesLeft(state));
  // 52 cards bound the draws per pass; the guard keeps a malformed state from looping.
  for (let guard = 0; guard < 200; guard++) {
    if (wasteTopPlays(s)) return true;
    let next;
    if (s.stock.length > 0) next = reduce(s, { type: 'draw' });
    else if (recycles > 0 && recycleError(s) === null) {
      recycles--;
      next = reduce(s, { type: 'recycle' });
    } else return false;
    if ('error' in next) return false;
    s = next.state;
  }
  return false;
}

/** Some legal card move is in a tier H1..H7 (condition 1 of 5.3, negated). */
export function hasUsefulCardMove(state: SolitaireState, options: HintOptions = {}): boolean {
  return legalMoves(state).some((a) => {
    const c = classify(state, a, options.previous);
    return c.kind === 'hint' && c.rank !== 'H8';
  });
}

/**
 * Section 5.3: true when no legal non-pointless card move exists (tiers H1..H7 are
 * empty) and drawing cannot help. A won game is never reported. This never says the
 * deal is unwinnable: foundation-to-tableau moves (P4) are ignored and nothing is
 * searched ahead.
 */
export function noUsefulMoves(state: SolitaireState, options: HintOptions = {}): boolean {
  if (isWon(state)) return false;
  return !hasUsefulCardMove(state, options) && !drawingCanHelp(state);
}
