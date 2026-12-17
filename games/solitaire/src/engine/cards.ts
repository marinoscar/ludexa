import type { Card, CardCode, FoundationId, PileId, Rank, Suit, TableauId } from './types';

/** D2: clubs, diamonds, hearts, spades. */
export const SUITS: readonly Suit[] = ['C', 'D', 'H', 'S'];
export const RANKS: readonly Rank[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
export const FOUNDATION_IDS: readonly FoundationId[] = ['F0', 'F1', 'F2', 'F3'];
export const TABLEAU_IDS: readonly TableauId[] = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
export const PILE_IDS: readonly PileId[] = ['stock', 'waste', ...FOUNDATION_IDS, ...TABLEAU_IDS];

const RANK_LETTERS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

/** R3: hearts and diamonds are red. */
export function isRed(suit: Suit): boolean {
  return suit === 'H' || suit === 'D';
}

/** Rank then suit: `AS`, `10H`, `QD`. */
export function cardCode(card: Pick<Card, 'suit' | 'rank'>): CardCode {
  return RANK_LETTERS[card.rank] + card.suit;
}

/** D2: `deck[i]` is suit `floor(i / 13)`, rank `i % 13 + 1`. */
export function cardFromIndex(i: number, faceUp = false): Card {
  return { suit: SUITS[Math.floor(i / 13)]!, rank: ((i % 13) + 1) as Rank, faceUp };
}

/** The D2 index of a card (0..51), used to check that every card appears once. */
export function cardIndex(card: Pick<Card, 'suit' | 'rank'>): number {
  return SUITS.indexOf(card.suit) * 13 + card.rank - 1;
}

/** R3: `upper` may go onto `lower` in the tableau. */
export function buildsOn(upper: Card, lower: Card): boolean {
  return lower.faceUp && lower.rank === upper.rank + 1 && isRed(lower.suit) !== isRed(upper.suit);
}

/** R4: the cards, bottom first, are all face up and descend by one in alternating colours. */
export function isRun(cards: readonly Card[]): boolean {
  if (cards.length === 0) return false;
  for (let i = 0; i < cards.length; i++) {
    if (!cards[i]!.faceUp) return false;
    if (i > 0 && !buildsOn(cards[i]!, cards[i - 1]!)) return false;
  }
  return true;
}

export function isFoundationId(id: string): id is FoundationId {
  return (FOUNDATION_IDS as readonly string[]).includes(id);
}

export function isTableauId(id: string): id is TableauId {
  return (TABLEAU_IDS as readonly string[]).includes(id);
}

export function isPileId(id: unknown): id is PileId {
  return typeof id === 'string' && (PILE_IDS as readonly string[]).includes(id);
}

export function pileIndex(id: FoundationId | TableauId): number {
  return Number(id.slice(1));
}
