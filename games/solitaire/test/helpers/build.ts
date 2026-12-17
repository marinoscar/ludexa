/** Build positions from card codes for rule tests. `QD` is face up, `qd` face down. */
import type { Card, Rank, SolitaireState, Suit } from '../../src/engine';

const RANKS: Record<string, Rank> = {
  A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 11, Q: 12, K: 13,
};

export function card(code: string): Card {
  const faceUp = code === code.toUpperCase();
  const up = code.toUpperCase();
  const rank = RANKS[up.slice(0, -1)];
  const suit = up.slice(-1) as Suit;
  if (!rank || !'CDHS'.includes(suit)) throw new Error(`bad card code ${code}`);
  return { suit, rank, faceUp };
}

export function cards(codes: string): Card[] {
  return codes.trim() === '' ? [] : codes.trim().split(/\s+/).map(card);
}

export function code(c: Card): string {
  const r = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'][c.rank] + c.suit;
  return c.faceUp ? r : r.toLowerCase();
}

export function codes(pile: readonly Card[]): string {
  return pile.map(code).join(' ');
}

export interface Layout {
  stock?: string;
  waste?: string;
  wasteFan?: number;
  foundations?: [string, string, string, string];
  tableau?: string[];
  drawMode?: 1 | 3;
  scoring?: 'standard' | 'vegas' | 'none';
  pass?: number;
}

/** A position (not necessarily 52 cards: the rules never count them). */
export function position(l: Layout): SolitaireState {
  const tableau = [...(l.tableau ?? [])];
  while (tableau.length < 7) tableau.push('');
  const pass = l.pass ?? 1;
  return {
    dealAlgorithm: 1,
    seed: 0,
    drawMode: l.drawMode ?? 1,
    scoring: l.scoring ?? 'standard',
    timed: false,
    stock: cards(l.stock ?? ''),
    waste: cards(l.waste ?? ''),
    wasteFan: l.wasteFan ?? 0,
    foundations: (l.foundations ?? ['', '', '', '']).map(cards) as unknown as SolitaireState['foundations'],
    tableau: tableau.map(cards) as unknown as SolitaireState['tableau'],
    pass,
    recycles: pass - 1,
  };
}

/** Freeze a state deeply, so any mutation by the engine throws in strict mode. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** A deep copy of JSON-safe data (states and saves are JSON-safe). */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
