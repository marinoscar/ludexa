/**
 * What a screen reader hears for each pile (design record A7). Pure.
 *
 * "Column 3: 2 face-down cards, face up Nine of spades, Eight of hearts"
 * "Stock, 18 cards"  ·  "Stock, empty, tap to turn the waste over"  ·  "Stock, empty, no more passes"
 * "Waste, 5 cards, top Queen of diamonds"
 * "Hearts foundation, up to Four"  ·  "Foundation 2, empty"
 */
import { passesLeft } from '../engine/rules';
import type { Card, PileId, SolitaireState } from '../engine/types';
import { cardName } from '../hints/text';

const RANK_NAMES = ['', 'Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
const SUIT_TITLES = { C: 'Clubs', D: 'Diamonds', H: 'Hearts', S: 'Spades' } as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function columnLabel(index: number, cards: readonly Card[]): string {
  const name = `Column ${index + 1}`;
  if (cards.length === 0) return `${name}, empty`;
  const down = cards.filter((c) => !c.faceUp).length;
  const up = cards.filter((c) => c.faceUp).map(cardName);
  const parts: string[] = [];
  if (down > 0) parts.push(`${plural(down, 'face-down card')}`);
  if (up.length > 0) parts.push(`face up ${up.join(', ')}`);
  return `${name}: ${parts.join(', ')}`;
}

export function foundationLabel(index: number, cards: readonly Card[]): string {
  const top = cards[cards.length - 1];
  if (!top) return `Foundation ${index + 1}, empty`;
  return `${SUIT_TITLES[top.suit]} foundation, up to ${RANK_NAMES[top.rank]}`;
}

export function stockLabel(state: SolitaireState): string {
  if (state.stock.length > 0) return `Stock, ${plural(state.stock.length, 'card')}`;
  if (state.waste.length === 0) return 'Stock, empty';
  return passesLeft(state) > 0 ? 'Stock, empty, tap to turn the waste over' : 'Stock, empty, no more passes';
}

export function wasteLabel(state: SolitaireState): string {
  const top = state.waste[state.waste.length - 1];
  if (!top) return 'Waste, empty';
  return `Waste, ${plural(state.waste.length, 'card')}, top ${cardName(top)}`;
}

/** The label of any pile. */
export function pileLabel(state: SolitaireState, pile: PileId): string {
  if (pile === 'stock') return stockLabel(state);
  if (pile === 'waste') return wasteLabel(state);
  const index = Number(pile.slice(1));
  if (pile.startsWith('F')) return foundationLabel(index, state.foundations[index] ?? []);
  return columnLabel(index, state.tableau[index] ?? []);
}
