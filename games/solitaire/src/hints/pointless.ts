/** Section 5.1 of the design record: pointless moves. */
import type { SolitaireAction, SolitaireState } from '../engine/types';
import { classify } from './classify';
import type { PointlessReason } from './types';

/**
 * Which rule of 5.1 makes `action` pointless in `state`, or null. Defined for legal
 * actions (plus P5, foundation to foundation, which is illegal anyway); an illegal
 * action, a draw, a recycle and a flip give null. `previous` is the last accepted
 * action, for P3. A tableau move that reveals nothing, is not H5 or H6 and does not
 * go to a foundation is P1 (this includes emptying a column that no King can fill now).
 */
export function pointlessReason(state: SolitaireState, action: SolitaireAction, previous?: SolitaireAction): PointlessReason | null {
  const c = classify(state, action, previous);
  return c.kind === 'pointless' ? c.reason : null;
}

/** True when `action` is a pointless move by section 5.1. Pointless moves stay legal; they are never hinted. */
export function isPointless(state: SolitaireState, action: SolitaireAction, previous?: SolitaireAction): boolean {
  return pointlessReason(state, action, previous) !== null;
}
