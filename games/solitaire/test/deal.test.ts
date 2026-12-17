import { createRng } from '@ludexa/game-sdk';
import { describe, expect, it } from 'vitest';
import { cardCode, create, deal, mulberry32, shuffledDeck, solitaireEngine } from '../src/engine';
import { codes } from './helpers/build';

const top = (p: readonly { suit: string; rank: number }[]) => cardCode(p[p.length - 1] as never);

describe('deal (record section 7, R2)', () => {
  // The record's reference vectors. Stock arrays keep their top (next draw) last.
  it.each([
    [1, 'QD 6S JD JC 5S 6H', 'QD 3S 9H 9C 7S 8C 4D', 'KC 2C JH'],
    [42, '3S 9S 2D KD KS 9H', '3S JS 4D 10S 6S 5C QH', '8H 5D 2C'],
    [4294967295, '8H 2C 7S 2D 4D JS', '8H QC AH 9C AC AS 9H', 'QD JD KH'],
  ])('seed %i reproduces the reference vectors', (seed, deck0, tops, stock3) => {
    expect(shuffledDeck(seed).slice(0, 6).map(cardCode).join(' ')).toBe(deck0);
    const s = deal({ seed, drawMode: 1, scoring: 'standard', timed: false });
    expect(s.tableau.map(top).join(' ')).toBe(tops);
    expect(s.stock.slice(-3).reverse().map(cardCode).join(' ')).toBe(stock3);
  });

  it('deals by rows: column n holds n + 1 cards, only the top face up, and deck[28] is drawn first', () => {
    const deck = shuffledDeck(7);
    const s = create({ seed: 7 });
    s.tableau.forEach((col, n) => {
      expect(col).toHaveLength(n + 1);
      col.forEach((c, i) => expect(c.faceUp).toBe(i === n));
    });
    // Row 0 is deck[0..6] on T0..T6, row 1 is deck[7..12] on T1..T6, and so on.
    expect(cardCode(s.tableau[0][0])).toBe(cardCode(deck[0]));
    expect(cardCode(s.tableau[6][0])).toBe(cardCode(deck[6]));
    expect(cardCode(s.tableau[1][1])).toBe(cardCode(deck[7]));
    expect(cardCode(s.tableau[6][6])).toBe(cardCode(deck[27]));
    expect(s.stock).toHaveLength(24);
    expect(s.stock.every((c) => !c.faceUp)).toBe(true);
    expect(cardCode(s.stock[s.stock.length - 1])).toBe(cardCode(deck[28]));
    expect(cardCode(s.stock[0])).toBe(cardCode(deck[51]));
    expect(s).toMatchObject({ dealAlgorithm: 1, seed: 7, pass: 1, recycles: 0, wasteFan: 0, waste: [] });
  });

  it('mulberry32 output is pinned (first outputs of seed 1, as unsigned 32-bit integers)', () => {
    const next = mulberry32(1);
    expect([next(), next(), next()].map((x) => Math.round(x * 4294967296))).toMatchInlineSnapshot(`
      [
        2693262067,
        11749833,
        2265367787,
      ]
    `);
  });

  it('the same seed gives the same full deal (snapshot of several seeds)', () => {
    const layout = (seed: number) => {
      const s = create({ seed });
      return [`stock ${codes(s.stock)}`, ...s.tableau.map((c, i) => `T${i} ${codes(c)}`)].join('\n');
    };
    for (const seed of [0, 1, 2, 42, 123456789, 4294967295]) {
      expect(layout(seed)).toMatchSnapshot(`seed ${seed}`);
    }
  });

  it('create takes the seed from the rng state when none is given, and refuses a bad seed', () => {
    expect(solitaireEngine.create({}, createRng(4294967295)).board.seed).toBe(4294967295);
    expect(solitaireEngine.create({}, createRng(42)).board).toEqual(create({ seed: 42 }));
    expect(solitaireEngine.create({ seed: 7 }, createRng(42)).board.seed).toBe(7);
    expect(() => create({ seed: -1 })).toThrow(RangeError);
    expect(() => create({ seed: 1.5 })).toThrow(RangeError);
    expect(() => create({})).toThrow(RangeError);
  });

  it('keeps the chosen modes (R14)', () => {
    const s = create({ seed: 3, drawMode: 3, scoring: 'vegas', timed: true });
    expect(s).toMatchObject({ drawMode: 3, scoring: 'vegas', timed: true });
    expect(create({ seed: 3 })).toMatchObject({ drawMode: 1, scoring: 'standard', timed: false });
  });
});
