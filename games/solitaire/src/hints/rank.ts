/** Section 5.2 of the design record: the hint list, ranked. */
import { isFoundationId, isTableauId, pileIndex } from '../engine/cards';
import { legalMoves } from '../engine/rules';
import type { PileId, SolitaireAction, SolitaireState } from '../engine/types';
import { classify, pileCards } from './classify';
import { drawingCanHelp } from './no-moves';
import { hintText } from './text';
import type { Hint, HintOptions, HintRank } from './types';

const TIERS: readonly HintRank[] = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8'];

interface Candidate {
  readonly action: SolitaireAction;
  readonly rank: HintRank;
  readonly key: readonly number[];
}

function faceDown(state: SolitaireState, id: PileId): number {
  return pileCards(state, id).filter((c) => !c.faceUp).length;
}

/**
 * The sort key: the tier; inside H2 the source column with the most face-down cards;
 * then the record's tie-breaks (source waste before tableau, lowest source column,
 * destination foundation before tableau, non-empty before empty destination, lowest
 * destination index); last, the longer unit first, so the order is total.
 */
function sortKey(state: SolitaireState, action: SolitaireAction, rank: HintRank): number[] {
  const tier = TIERS.indexOf(rank);
  if (action.type !== 'move') return [tier, 0, 0, 0, 0, 0, 0, 0];
  const { from, to } = action;
  const fromColumn = isTableauId(from);
  return [
    tier,
    rank === 'H2' ? -faceDown(state, from) : 0,
    from === 'waste' ? 0 : 1,
    fromColumn ? pileIndex(from) : -1,
    isFoundationId(to) ? 0 : 1,
    pileCards(state, to).length > 0 ? 0 : 1,
    isFoundationId(to) || isTableauId(to) ? pileIndex(to) : -1,
    -(action.count ?? 1),
  ];
}

function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

function source(state: SolitaireState, action: SolitaireAction): Hint['source'] {
  if (action.type === 'draw') return { pile: 'stock', index: state.stock.length - 1 };
  if (action.type === 'recycle') return { pile: 'waste', index: 0 };
  if (action.type !== 'move') return { pile: action.column, index: 0 };
  return { pile: action.from, index: pileCards(state, action.from).length - (action.count ?? 1) };
}

function target(action: SolitaireAction): Hint['target'] {
  if (action.type === 'draw') return { pile: 'waste' };
  if (action.type === 'recycle') return { pile: 'stock' };
  if (action.type !== 'move') return { pile: action.column };
  return { pile: action.to };
}

/**
 * Collapse equivalent destinations, as tap-to-move does (4.2): one unit going to several
 * empty foundations (an Ace) keeps only the lowest index; one unit going to several
 * empty columns (a King) keeps only the lowest index. The cards end the same either way,
 * so cycling through copies would only waste the player's presses.
 */
function equivalenceKey(state: SolitaireState, action: SolitaireAction): string | null {
  if (action.type !== 'move') return null;
  const to = action.to;
  if (pileCards(state, to).length > 0) return null;
  const group = isFoundationId(to) ? 'F' : 'T';
  return `${action.from}:${action.count ?? 1}:${group}`;
}

/**
 * Every legal, non-pointless move, ordered by section 5.2 (tiers H1..H8, then the
 * tie-breaks). Empty when the record's "No more useful moves" holds (5.3): the UI then
 * shows that bar instead of a hint. Pure: never plays a move and never changes `state`.
 * `previous` (the last accepted action) drives P3.
 */
export function rankHints(state: SolitaireState, options: HintOptions = {}): Hint[] {
  const candidates: Candidate[] = [];
  for (const action of legalMoves(state)) {
    const c = classify(state, action, options.previous);
    if (c.kind !== 'hint') continue;
    candidates.push({ action, rank: c.rank, key: sortKey(state, action, c.rank) });
  }
  candidates.sort((a, b) => compareKeys(a.key, b.key));

  const seen = new Set<string>();
  const kept = candidates.filter((c) => {
    const k = equivalenceKey(state, c.action);
    if (k === null) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // 5.3: with no H1..H7 move, a draw or recycle is a hint only if drawing can help.
  if (kept.every((c) => c.rank === 'H8') && !drawingCanHelp(state)) return [];

  return kept.map(({ action, rank }) => ({
    action,
    rank,
    source: source(state, action),
    target: target(action),
    text: hintText(state, action),
  }));
}
