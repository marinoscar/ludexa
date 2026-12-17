/**
 * Sorts one legal action into a hint tier (section 5.2) or a pointless rule (section 5.1)
 * of `docs/decisions/solitaire.md`. Pure: reads the state, never changes it.
 */
import { isFoundationId, isTableauId, pileIndex } from '../engine/cards';
import { fitsFoundation, moveError, recycleError } from '../engine/rules';
import type { Card, PileId, SolitaireAction, SolitaireState } from '../engine/types';
import type { HintRank, PointlessReason } from './types';

export type Classification =
  | { readonly kind: 'hint'; readonly rank: HintRank }
  | { readonly kind: 'pointless'; readonly reason: PointlessReason }
  /** Illegal, or a `flip` (an engine-made state never needs one, R8): neither hinted nor counted. */
  | { readonly kind: 'none' };

const NONE: Classification = { kind: 'none' };

export function pileCards(state: SolitaireState, id: PileId): readonly Card[] {
  if (id === 'stock') return state.stock;
  if (id === 'waste') return state.waste;
  if (isFoundationId(id)) return state.foundations[pileIndex(id)]!;
  return state.tableau[pileIndex(id)]!;
}

/** A card that may go to some foundation now. */
function fitsAnyFoundation(state: SolitaireState, card: Card): boolean {
  return state.foundations.some((f) => fitsFoundation(card, f));
}

/** H6: a King that is not at a column's bottom (face up, so it heads a movable run), or the waste's top King. */
function kingCanFill(state: SolitaireState, except: number): boolean {
  const w = state.waste[state.waste.length - 1];
  if (w && w.rank === 13) return true;
  return state.tableau.some((col, i) => i !== except && col.some((c, j) => j > 0 && c.faceUp && c.rank === 13));
}

function isReverse(action: { from: PileId; to: PileId; count?: number }, previous: SolitaireAction | undefined): boolean {
  return (
    previous !== undefined &&
    previous.type === 'move' &&
    previous.from === action.to &&
    previous.to === action.from &&
    (previous.count ?? 1) === (action.count ?? 1)
  );
}

export function classify(state: SolitaireState, action: SolitaireAction, previous?: SolitaireAction): Classification {
  if (action.type === 'draw') return state.stock.length > 0 ? { kind: 'hint', rank: 'H8' } : NONE;
  if (action.type === 'recycle') return recycleError(state) === null ? { kind: 'hint', rank: 'H8' } : NONE;
  if (action.type !== 'move') return NONE;
  const { from, to } = action;
  const count = action.count ?? 1;
  if (isFoundationId(from) && isFoundationId(to)) return { kind: 'pointless', reason: 'P5' };
  if (moveError(state, from, to, count) !== null) return NONE;
  if (isFoundationId(from)) return { kind: 'pointless', reason: 'P4' };
  if (isReverse(action, previous)) return { kind: 'pointless', reason: 'P3' };

  if (from === 'waste') return { kind: 'hint', rank: isFoundationId(to) ? 'H3' : 'H7' };

  // From a tableau column (moveError has ruled out the stock as a source).
  if (!isTableauId(from)) return NONE;
  const col = pileCards(state, from);
  const under = col[col.length - count - 1];
  const reveals = under !== undefined && !under.faceUp;
  if (isFoundationId(to)) return { kind: 'hint', rank: reveals ? 'H1' : 'H4' };
  if (reveals) return { kind: 'hint', rank: 'H2' };
  if (under !== undefined) {
    // The card under the unit is face up: a run split.
    return fitsAnyFoundation(state, under) ? { kind: 'hint', rank: 'H5' } : { kind: 'pointless', reason: 'P1' };
  }
  // The unit is the whole column, so the move empties it.
  const head = col[0]!;
  if (head.rank === 13) return { kind: 'pointless', reason: pileCards(state, to).length === 0 ? 'P2' : 'P1' };
  if (kingCanFill(state, pileIndex(from))) return { kind: 'hint', rank: 'H6' };
  // Emptying a column no King can fill now: the record's "non-pointless" is "in a tier H1..H7"
  // (section 5.3), and this move is in none, so it counts as the run shuffle of P1.
  return { kind: 'pointless', reason: 'P1' };
}
