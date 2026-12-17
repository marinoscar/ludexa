/**
 * Keyboard focus on the table (design record 4.3, issue #23): one roving focus over the
 * piles; in a column it moves through the face-up cards. Pure.
 */
import { isTableauId, pileIndex } from '../engine/cards';
import type { PileId, SolitaireState, TableauId } from '../engine/types';
import { pileCards } from '../hints/classify';

/** The focused pile and, in a column, the focused card (index, bottom first); -1 means the top card. */
export interface Focus {
  readonly pile: PileId;
  readonly index: number;
}

export const INITIAL_FOCUS: Focus = { pile: 'stock', index: -1 };

/** The top row's slots, left to right, over columns 0..6 (null: the gap). 4.4 mirrors it. */
export function topRowSlots(leftHanded: boolean): readonly (PileId | null)[] {
  return leftHanded ? ['F0', 'F1', 'F2', 'F3', null, 'waste', 'stock'] : ['stock', 'waste', null, 'F0', 'F1', 'F2', 'F3'];
}

/** The card a focus stands on: the index in its pile, or -1 for an empty pile (or the stock and other piles: their top). */
export function focusedIndex(state: SolitaireState, focus: Focus): number {
  const cards = pileCards(state, focus.pile);
  if (cards.length === 0) return -1;
  const topIndex = cards.length - 1;
  if (!isTableauId(focus.pile) || focus.index < 0 || focus.index > topIndex || !cards[focus.index]!.faceUp) return topIndex;
  return focus.index;
}

export type FocusKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

/** Where an arrow key takes the focus (4.3). Stops at the ends. */
export function moveFocus(state: SolitaireState, focus: Focus, key: FocusKey, leftHanded = false): Focus {
  const slots = topRowSlots(leftHanded);
  const row = slots.filter((s): s is PileId => s !== null);
  if (!isTableauId(focus.pile)) {
    const at = row.indexOf(focus.pile);
    if (key === 'ArrowLeft') return { pile: row[Math.max(0, at - 1)]!, index: -1 };
    if (key === 'ArrowRight') return { pile: row[Math.min(row.length - 1, at + 1)]!, index: -1 };
    if (key === 'ArrowDown') return { pile: `T${slots.indexOf(focus.pile)}` as TableauId, index: -1 };
    return focus;
  }
  const n = pileIndex(focus.pile);
  if (key === 'ArrowLeft') return { pile: `T${Math.max(0, n - 1)}` as TableauId, index: -1 };
  if (key === 'ArrowRight') return { pile: `T${Math.min(6, n + 1)}` as TableauId, index: -1 };
  const cards = state.tableau[n]!;
  const at = focusedIndex(state, focus);
  if (key === 'ArrowDown') return at >= 0 && at < cards.length - 1 ? { pile: focus.pile, index: at + 1 } : { pile: focus.pile, index: -1 };
  // Up: a deeper face-up card, else the top-row pile above (the gap goes to the waste).
  if (at > 0 && cards[at - 1]!.faceUp) return { pile: focus.pile, index: at - 1 };
  const above = slots[n] ?? 'waste';
  return { pile: above, index: -1 };
}

/** A focus whose card no longer exists (after any change) falls back to the pile's top. */
export function normalizeFocus(state: SolitaireState, focus: Focus): Focus {
  if (focus.index < 0) return focus;
  const cards = pileCards(state, focus.pile);
  return focusedIndex(state, focus) === focus.index && focus.index < cards.length - 1 ? focus : { pile: focus.pile, index: -1 };
}
