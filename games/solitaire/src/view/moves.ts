/**
 * What an input means (issue #23), as pure functions of the position: which unit a
 * touched card heads, where tap-to-move sends it (design record 4.2), which piles accept
 * it, where a drag lands (I4, I6). No DOM, no React: the view, the tests and the e2e
 * harness all call these.
 */
import { FOUNDATION_IDS, TABLEAU_IDS, isFoundationId, isTableauId, pileIndex } from '../engine/cards';
import { moveError, passesLeft, recycleError } from '../engine/rules';
import type { Card, PileId, SolitaireAction, SolitaireState, TableauId } from '../engine/types';
import { pileCards } from '../hints/classify';
import type { PlacedCard } from './Board';
import type { BoardLayout } from './layout';

/** A unit: the pile it is in, the index of its head card (bottom first) and how many cards it has. */
export interface Unit {
  readonly pile: PileId;
  readonly index: number;
  readonly count: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The unit headed by card `index` of `pile`, or null when that card cannot be picked up:
 * a face-down card, the stock, a covered waste or foundation card (only the top one
 * plays), a tableau card whose cards on top are not a run (R4).
 */
export function unitAt(state: SolitaireState, pile: PileId, index: number): Unit | null {
  if (pile === 'stock') return null;
  const cards = pileCards(state, pile);
  const card = cards[index];
  if (!card || !card.faceUp) return null;
  const count = cards.length - index;
  if (!isTableauId(pile) && count !== 1) return null;
  // R4: face-up cards in a column always form a run; a face-down card above would not.
  for (let i = index + 1; i < cards.length; i++) if (!cards[i]!.faceUp) return null;
  return { pile, index, count };
}

/** The move of `unit` to `to`, or null when it is not legal. */
export function moveTo(state: SolitaireState, unit: Unit, to: PileId): SolitaireAction | null {
  if (to === unit.pile || moveError(state, unit.pile, to, unit.count) !== null) return null;
  return unit.count === 1 ? { type: 'move', from: unit.pile, to } : { type: 'move', from: unit.pile, to, count: unit.count };
}

/** Every pile that accepts `unit` now (foundations first, then columns). */
export function legalTargets(state: SolitaireState, unit: Unit): PileId[] {
  return [...FOUNDATION_IDS, ...TABLEAU_IDS].filter((to) => moveTo(state, unit, to) !== null);
}

/** R9–R12: a tap on the stock draws, or recycles; null when it can do neither. */
export function stockAction(state: SolitaireState): SolitaireAction | null {
  if (state.stock.length > 0) return { type: 'draw' };
  return recycleError(state) === null ? { type: 'recycle' } : null;
}

/** R12: the empty stock with no pass left (a tap says "No more passes"). */
export function noPassesLeft(state: SolitaireState): boolean {
  return state.stock.length === 0 && state.waste.length > 0 && passesLeft(state) <= 0;
}

/** I5, F key: the top card of `pile` to its foundation, or null. */
export function foundationAction(state: SolitaireState, pile: PileId): SolitaireAction | null {
  if (pile === 'stock' || isFoundationId(pile)) return null;
  const cards = pileCards(state, pile);
  if (cards.length === 0) return null;
  const unit: Unit = { pile, index: cards.length - 1, count: 1 };
  for (const to of FOUNDATION_IDS) {
    const action = moveTo(state, unit, to);
    if (action) return action;
  }
  return null;
}

/**
 * 4.2: where a tap on the unit sends it, or null (the card shakes, I2).
 * 1. A foundation (a single card; an Ace to the lowest empty one).
 * 2. A column move that reveals a face-down card: a non-empty column before an empty one.
 * 3. A move onto a non-empty column (no reveal).
 * 4. A King-headed unit to an empty column, unless the King is at its column's bottom.
 * Ties: the lowest column index.
 */
export function tapTarget(state: SolitaireState, unit: Unit): SolitaireAction | null {
  if (unit.count === 1) {
    for (const to of FOUNDATION_IDS) {
      const action = moveTo(state, unit, to);
      if (action) return action;
    }
  }
  const source = pileCards(state, unit.pile);
  const under: Card | undefined = isTableauId(unit.pile) ? source[unit.index - 1] : undefined;
  const reveals = under !== undefined && !under.faceUp;
  const columns = TABLEAU_IDS.filter((to) => moveTo(state, unit, to) !== null);
  const isEmpty = (to: TableauId) => state.tableau[pileIndex(to)]!.length === 0;
  const nonEmpty = columns.filter((to) => !isEmpty(to));
  const empty = columns.filter(isEmpty);
  if (reveals) {
    const to = nonEmpty[0] ?? empty[0];
    return to ? moveTo(state, unit, to) : null;
  }
  if (nonEmpty[0]) return moveTo(state, unit, nonEmpty[0]);
  const kingAtBottom = isTableauId(unit.pile) && unit.index === 0;
  if (empty[0] && !kingAtBottom) return moveTo(state, unit, empty[0]);
  return null;
}

/** What a tap on card `index` of `pile` (or on the pile itself, `index` -1) does under tap-to-move (I1). */
export function tapAction(state: SolitaireState, pile: PileId, index: number): SolitaireAction | null {
  if (pile === 'stock') return stockAction(state);
  const unit = unitAt(state, pile, index);
  return unit ? tapTarget(state, unit) : null;
}

/**
 * I6: the region a pile answers to. A column: its width plus half the gap on each side,
 * from its top to the bottom of the board. Any other pile: its card, plus half the gap
 * around it (the waste: its whole fan).
 */
export function hitRegion(layout: BoardLayout, placed: Record<PileId, PlacedCard[]>, pile: PileId): Rect {
  const { card, gap } = layout;
  const base = layout.piles[pile];
  const half = gap / 2;
  if (isTableauId(pile)) {
    return { x: base.x - half, y: base.y - half, width: card.width + gap, height: Math.max(layout.size.height, layout.bottom) - base.y + half };
  }
  const xs = [base.x, ...placed[pile].map((p) => p.x)];
  const ys = [base.y, ...placed[pile].map((p) => p.y)];
  const x = Math.min(...xs) - half;
  const y = Math.min(...ys) - half;
  return { x, y, width: Math.max(...xs) - Math.min(...xs) + card.width + gap, height: Math.max(...ys) - Math.min(...ys) + card.height + gap };
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * I4: where a dragged unit lands. `dragged` is the rect of the dragged head card on the
 * board. Among `targets` (the legal piles), the one whose hit region overlaps it most;
 * a generous zone: the region grows by a quarter card on each side. Null: no legal
 * overlap, the cards travel back.
 */
export function dropTarget(layout: BoardLayout, placed: Record<PileId, PlacedCard[]>, targets: readonly PileId[], dragged: Rect): PileId | null {
  const grow = Math.round(layout.card.width / 4);
  let best: PileId | null = null;
  let bestArea = 0;
  for (const pile of targets) {
    const r = hitRegion(layout, placed, pile);
    const area = overlap(dragged, { x: r.x - grow, y: r.y - grow, width: r.width + 2 * grow, height: r.height + 2 * grow });
    if (area > bestArea) {
      best = pile;
      bestArea = area;
    }
  }
  return best;
}

/** The pile whose hit region holds the point (columns first, they reach the bottom), or null. */
export function pileAt(layout: BoardLayout, placed: Record<PileId, PlacedCard[]>, x: number, y: number): PileId | null {
  const order: PileId[] = [...TABLEAU_IDS, 'stock', 'waste', ...FOUNDATION_IDS];
  for (const pile of order) {
    const r = hitRegion(layout, placed, pile);
    if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) return pile;
  }
  return null;
}

/**
 * The card under a point, from the committed position (never from what is on screen:
 * a card still travelling, or being dragged, never takes a tap meant for the pile under
 * it). The topmost card whose rect holds the point, else the pile whose region holds it
 * with index -1, else null.
 */
export function cardAt(layout: BoardLayout, placed: Record<PileId, PlacedCard[]>, x: number, y: number): { pile: PileId; index: number } | null {
  const { width, height } = layout.card;
  const order: PileId[] = ['stock', 'waste', ...FOUNDATION_IDS, ...TABLEAU_IDS];
  for (const pile of order) {
    const cards = placed[pile];
    for (let k = cards.length - 1; k >= 0; k--) {
      const p = cards[k]!;
      if (x >= p.x && x < p.x + width && y >= p.y && y < p.y + height) return { pile, index: p.index };
    }
  }
  const pile = pileAt(layout, placed, x, y);
  return pile ? { pile, index: -1 } : null;
}
