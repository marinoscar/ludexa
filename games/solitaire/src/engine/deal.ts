import { cardFromIndex } from './cards';
import { mulberry32 } from './rng';
import type { Card, DrawMode, ScoringMode, SolitaireState } from './types';

/** D1: seeds are 32-bit unsigned integers. */
export function isValidSeed(seed: unknown): seed is number {
  return typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;
}

/** D2 + D4: the 52 cards (face down) in shuffled order; `deck[0]` is dealt first. */
export function shuffledDeck(seed: number): Card[] {
  const next = mulberry32(seed);
  const deck: Card[] = [];
  for (let i = 0; i < 52; i++) deck.push(cardFromIndex(i));
  for (let i = 51; i >= 1; i--) {
    const j = Math.floor(next() * (i + 1));
    const t = deck[i];
    deck[i] = deck[j]!;
    deck[j] = t!;
  }
  return deck;
}

export interface DealOptions {
  readonly seed: number;
  readonly drawMode: DrawMode;
  readonly scoring: ScoringMode;
  readonly timed: boolean;
}

/**
 * R2: deal by rows, left to right. Row r puts one card on each of T r..T6, the one on
 * T r face up. The other 24 cards form the stock, `deck[28]` drawn first (so it is the
 * top of the stock, the last element of the array).
 */
export function deal(options: DealOptions): SolitaireState {
  if (!isValidSeed(options.seed)) throw new RangeError('seed must be an integer from 0 to 4294967295');
  const deck = shuffledDeck(options.seed);
  const tableau: Card[][] = [[], [], [], [], [], [], []];
  let k = 0;
  for (let row = 0; row < 7; row++) {
    for (let col = row; col < 7; col++) {
      tableau[col]!.push({ ...deck[k++]!, faceUp: col === row });
    }
  }
  const stock = deck.slice(28).reverse();
  return {
    dealAlgorithm: 1,
    seed: options.seed,
    drawMode: options.drawMode,
    scoring: options.scoring,
    timed: options.timed,
    stock,
    waste: [],
    wasteFan: 0,
    foundations: [[], [], [], []],
    tableau: tableau as unknown as SolitaireState['tableau'],
    pass: 1,
    recycles: 0,
  };
}
