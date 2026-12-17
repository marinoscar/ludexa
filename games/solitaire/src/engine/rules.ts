import {
  FOUNDATION_IDS,
  TABLEAU_IDS,
  buildsOn,
  cardCode,
  isFoundationId,
  isPileId,
  isRun,
  isTableauId,
  pileIndex,
} from './cards';
import type {
  Card,
  DrawMode,
  MoveKind,
  MoveRecord,
  PileId,
  ReduceResult,
  ScoringMode,
  SolitaireAction,
  SolitaireErrorCode,
  SolitaireState,
} from './types';

type Pile = readonly Card[];

/** R12: passes allowed. Standard and None: unlimited. Vegas draw 1: 1. Vegas draw 3: 3. */
export function maxPasses(scoring: ScoringMode, drawMode: DrawMode): number {
  if (scoring !== 'vegas') return Infinity;
  return drawMode === 1 ? 1 : 3;
}

/** Passes still to start (0 when no recycle is left); `Infinity` when unlimited. */
export function passesLeft(state: SolitaireState): number {
  return maxPasses(state.scoring, state.drawMode) - state.pass;
}

/** R13: all 52 cards are on the foundations. */
export function isWon(state: SolitaireState): boolean {
  return state.foundations.every((f) => f.length === 13);
}

export function cardsOnFoundations(state: SolitaireState): number {
  return state.foundations.reduce((n, f) => n + f.length, 0);
}

function top(pile: Pile): Card | undefined {
  return pile[pile.length - 1];
}

function pileOf(state: SolitaireState, id: PileId): Pile {
  if (id === 'stock') return state.stock;
  if (id === 'waste') return state.waste;
  if (isFoundationId(id)) return state.foundations[pileIndex(id)]!;
  return state.tableau[pileIndex(id)]!;
}

/** R6: `card` may go onto `foundation`. */
export function fitsFoundation(card: Card, foundation: Pile): boolean {
  const t = top(foundation);
  if (!t) return card.rank === 1;
  return t.suit === card.suit && card.rank === t.rank + 1;
}

/** R3, R5: a unit headed by `head` may go onto `column`. */
export function fitsTableau(head: Card, column: Pile): boolean {
  const t = top(column);
  if (!t) return head.rank === 13;
  return buildsOn(head, t);
}

/** Why a card move is refused, or null when it is legal. Never throws. */
export function moveError(state: SolitaireState, from: unknown, to: unknown, count: unknown = 1): SolitaireErrorCode | null {
  if (!isPileId(from) || !isPileId(to)) return 'unknown-pile';
  if (from === to) return 'same-pile';
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return 'bad-count';
  if (from === 'stock') return 'bad-source';
  if (to === 'stock' || to === 'waste') return 'bad-target';
  if (isFoundationId(from) && isFoundationId(to)) return 'foundation-to-foundation';

  const source = pileOf(state, from);
  if (source.length === 0) return 'source-empty';
  if (count > 1 && !isTableauId(from)) return 'bad-count';
  if (count > source.length) return 'bad-count';
  const unit = source.slice(source.length - count);
  if (!unit[0]!.faceUp) return 'face-down-card';
  if (!isRun(unit)) return 'not-a-run';

  if (isFoundationId(to)) {
    if (count !== 1) return 'bad-count';
    return fitsFoundation(unit[0]!, pileOf(state, to)) ? null : 'foundation-mismatch';
  }
  const dest = pileOf(state, to);
  if (dest.length === 0) return unit[0]!.rank === 13 ? null : 'king-only';
  return fitsTableau(unit[0]!, dest) ? null : 'no-build';
}

function kindOf(from: PileId, to: PileId): MoveKind {
  if (from === 'waste') return isFoundationId(to) ? 'wasteToFoundation' : 'wasteToTableau';
  if (isFoundationId(from)) return 'foundationToTableau';
  return isFoundationId(to) ? 'tableauToFoundation' : 'tableauToTableau';
}

type MutablePiles = {
  waste: Card[];
  foundations: Card[][];
  tableau: Card[][];
};

function applyMove(state: SolitaireState, from: PileId, to: PileId, count: number): ReduceResult {
  const error = moveError(state, from, to, count);
  if (error) return { error };

  const piles: MutablePiles = {
    waste: state.waste as Card[],
    foundations: [...state.foundations] as Card[][],
    tableau: [...state.tableau] as Card[][],
  };
  // moveError has ruled out the stock as source or target.
  const get = (id: PileId): Card[] =>
    id === 'waste' || id === 'stock'
      ? piles.waste
      : isFoundationId(id)
        ? piles.foundations[pileIndex(id)]!
        : piles.tableau[pileIndex(id)]!;
  const set = (id: PileId, cards: Card[]): void => {
    if (id === 'waste' || id === 'stock') piles.waste = cards;
    else if (isFoundationId(id)) piles.foundations[pileIndex(id)] = cards;
    else piles.tableau[pileIndex(id)] = cards;
  };

  const source = get(from);
  const unit = source.slice(source.length - count);
  let rest = source.slice(0, source.length - count);
  let flipped: string | null = null;
  // R8: auto-flip a face-down card left on top of a column, in the same action.
  const exposed = rest[rest.length - 1];
  if (isTableauId(from) && exposed && !exposed.faceUp) {
    rest = [...rest.slice(0, -1), { ...exposed, faceUp: true }];
    flipped = cardCode(exposed);
  }
  set(from, rest);
  set(to, [...get(to), ...unit]);

  const next: SolitaireState = {
    ...state,
    waste: piles.waste,
    wasteFan: from === 'waste' ? Math.max(0, state.wasteFan - 1) : state.wasteFan,
    foundations: piles.foundations as unknown as SolitaireState['foundations'],
    tableau: piles.tableau as unknown as SolitaireState['tableau'],
  };
  const record: MoveRecord = {
    kind: kindOf(from, to),
    from,
    to,
    cards: unit.map(cardCode),
    flipped,
    recycleNumber: null,
    pass: state.pass,
  };
  return { state: next, events: [record] };
}

function draw(state: SolitaireState): ReduceResult {
  if (state.stock.length === 0) return { error: 'stock-empty' };
  const n = Math.min(state.drawMode, state.stock.length);
  // R10: cards move one at a time, so the last one drawn ends on top.
  const drawn = state.stock
    .slice(state.stock.length - n)
    .reverse()
    .map((c) => ({ ...c, faceUp: true }));
  const next: SolitaireState = {
    ...state,
    stock: state.stock.slice(0, state.stock.length - n),
    waste: [...state.waste, ...drawn],
    wasteFan: n,
  };
  const record: MoveRecord = {
    kind: 'draw',
    from: 'stock',
    to: 'waste',
    cards: drawn.map(cardCode),
    flipped: null,
    recycleNumber: null,
    pass: state.pass,
  };
  return { state: next, events: [record] };
}

/** R11, R12: why a recycle is refused, or null when it is legal. */
export function recycleError(state: SolitaireState): SolitaireErrorCode | null {
  if (state.stock.length > 0) return 'stock-not-empty';
  if (state.waste.length === 0) return 'waste-empty';
  if (passesLeft(state) <= 0) return 'no-passes-left';
  return null;
}

function recycle(state: SolitaireState): ReduceResult {
  const error = recycleError(state);
  if (error) return { error };
  // The first card drawn in the last pass is the first drawn in the next one.
  const stock = [...state.waste].reverse().map((c) => ({ ...c, faceUp: false }));
  const next: SolitaireState = {
    ...state,
    stock,
    waste: [],
    wasteFan: 0,
    pass: state.pass + 1,
    recycles: state.recycles + 1,
  };
  const record: MoveRecord = {
    kind: 'recycle',
    from: 'waste',
    to: 'stock',
    cards: state.waste.map(cardCode),
    flipped: null,
    recycleNumber: state.recycles + 1,
    pass: next.pass,
  };
  return { state: next, events: [record] };
}

function flip(state: SolitaireState, column: unknown): ReduceResult {
  if (typeof column !== 'string' || !isTableauId(column)) return { error: 'unknown-pile' };
  const i = pileIndex(column);
  const col = state.tableau[i]!;
  const t = top(col);
  if (!t || t.faceUp) return { error: 'nothing-to-flip' };
  const tableau = [...state.tableau] as Card[][];
  tableau[i] = [...col.slice(0, -1), { ...t, faceUp: true }];
  const record: MoveRecord = {
    kind: 'flip',
    from: column,
    to: column,
    cards: [],
    flipped: cardCode(t),
    recycleNumber: null,
    pass: state.pass,
  };
  return { state: { ...state, tableau: tableau as unknown as SolitaireState['tableau'] }, events: [record] };
}

/**
 * Apply one action. A refused action returns `{ error }` with a stable code; the state
 * passed in is never modified, whether the action is accepted or not.
 */
export function reduce(state: SolitaireState, action: SolitaireAction): ReduceResult {
  if (typeof action !== 'object' || action === null) return { error: 'unknown-action' };
  switch (action.type) {
    case 'draw':
      return draw(state);
    case 'recycle':
      return recycle(state);
    case 'move':
      return applyMove(state, action.from, action.to, action.count ?? 1);
    case 'flip':
      return flip(state, action.column);
    default:
      return { error: 'unknown-action' };
  }
}

/**
 * Every legal action, in a fixed order: flips, draw, recycle, waste moves, tableau
 * moves (each column, deepest unit first), foundation moves. Hints (#21) and
 * auto-move rank this list; it includes pointless moves (section 5.1).
 */
export function legalMoves(state: SolitaireState): SolitaireAction[] {
  const moves: SolitaireAction[] = [];
  for (const id of TABLEAU_IDS) {
    const t = top(state.tableau[pileIndex(id)]!);
    if (t && !t.faceUp) moves.push({ type: 'flip', column: id });
  }
  if (state.stock.length > 0) moves.push({ type: 'draw' });
  if (recycleError(state) === null) moves.push({ type: 'recycle' });

  const targets: PileId[] = [...FOUNDATION_IDS, ...TABLEAU_IDS];
  if (state.waste.length > 0) {
    for (const to of targets) if (moveError(state, 'waste', to) === null) moves.push({ type: 'move', from: 'waste', to });
  }
  for (const from of TABLEAU_IDS) {
    const col = state.tableau[pileIndex(from)]!;
    for (let count = col.length; count >= 1; count--) {
      if (!col[col.length - count]!.faceUp) continue;
      for (const to of targets) {
        if (moveError(state, from, to, count) === null) {
          moves.push(count === 1 ? { type: 'move', from, to } : { type: 'move', from, to, count });
        }
      }
    }
  }
  for (const from of FOUNDATION_IDS) {
    if (state.foundations[pileIndex(from)]!.length === 0) continue;
    for (const to of TABLEAU_IDS) if (moveError(state, from, to) === null) moves.push({ type: 'move', from, to });
  }
  return moves;
}
