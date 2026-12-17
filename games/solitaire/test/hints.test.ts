import { describe, expect, it } from 'vitest';
import {
  type SolitaireAction,
  cardName,
  isPointless,
  nextHintIndex,
  noUsefulMoves,
  pointlessReason,
  rankHints,
  reduce,
} from '../src';
import { board } from './helpers/board';
import { clone, deepFreeze } from './helpers/build';

const move = (from: string, to: string, count?: number): SolitaireAction =>
  (count && count > 1 ? { type: 'move', from, to, count } : { type: 'move', from, to }) as SolitaireAction;

function top(text: string, previous?: SolitaireAction) {
  const hints = rankHints(deepFreeze(board(text)), { previous });
  expect(hints.length).toBeGreaterThan(0);
  return hints[0];
}

describe('top hint per tier (section 5.2)', () => {
  it('H1: tableau to foundation that reveals a face-down card, over a waste play (H3)', () => {
    const h = top(`
      waste: AS
      T0: 5c AH
    `);
    expect(h).toMatchObject({ rank: 'H1', action: move('T0', 'F0'), source: { pile: 'T0', index: 1 }, target: { pile: 'F0' } });
    expect(h.text).toBe('Move Ace of hearts from column 1 to its foundation');
  });

  it('H2: tableau to tableau that reveals a face-down card, over a waste play to a foundation (H3)', () => {
    const h = top(`
      waste: AS
      T0: 5c 7H
      T1: 8S
    `);
    expect(h).toMatchObject({ rank: 'H2', action: move('T0', 'T1'), source: { pile: 'T0', index: 1 }, target: { pile: 'T1' } });
    expect(h.text).toBe('Move Seven of hearts from column 1 onto Eight of spades in column 2');
  });

  it('H3: waste to foundation, over a tableau to foundation that reveals nothing (H4)', () => {
    const hints = rankHints(board(`
      waste: AS
      T1: AH
    `));
    expect(hints.map((h) => [h.rank, h.action])).toEqual([
      ['H3', move('waste', 'F0')],
      ['H4', move('T1', 'F0')],
      ['H8', { type: 'recycle' }], // Standard: unlimited passes
    ]);
    expect(hints[0].text).toBe('Move Ace of spades from the waste to its foundation');
    expect(hints[0].source).toEqual({ pile: 'waste', index: 0 });
  });

  it('H4: tableau to foundation that empties a column, over a waste to tableau (H7)', () => {
    const h = top(`
      waste: 5C
      T0: AH
      T1: 6H
    `);
    expect(h).toMatchObject({ rank: 'H4', action: move('T0', 'F0') });
  });

  it('H5: a run split so the exposed card can go to a foundation next, over H7', () => {
    const h = top(`
      waste: 8C
      F0: AH 2H
      T0: 9d 3H 2C
      T1: 3D
      T2: 9H
    `);
    expect(h).toMatchObject({ rank: 'H5', action: move('T0', 'T1'), source: { pile: 'T0', index: 2 } });
  });

  it('H6: emptying a column while a King not at a column bottom can fill it, over H7', () => {
    const h = top(`
      waste: 4S
      T0: 5H
      T1: 6S
      T2: qc KD
      T3: 2d
      T4: 2s
      T5: 2h
      T6: 2c
    `);
    expect(h).toMatchObject({ rank: 'H6', action: move('T0', 'T1') });
  });

  it('H6 also counts the waste top King, and not a King at a column bottom', () => {
    const full = (waste: string) => `
      waste: ${waste}
      T0: 5H
      T1: 6S
      T2: KD
      T3: 2d
      T4: 2s
      T5: 2h
      T6: 2c
    `;
    expect(top(full('KC'))).toMatchObject({ rank: 'H6', action: move('T0', 'T1') });
    expect(pointlessReason(board(full('9C')), move('T0', 'T1'))).toBe('P1');
  });

  it('H7: waste to tableau, then H8 draw', () => {
    const hints = rankHints(board(`
      stock: 2d
      waste: 5C
      T0: 6H
    `));
    expect(hints.map((h) => h.rank)).toEqual(['H7', 'H8']);
    expect(hints[0]).toMatchObject({ action: move('waste', 'T0'), text: 'Move Five of clubs from the waste onto Six of hearts in column 1' });
    expect(hints[1]).toMatchObject({ action: { type: 'draw' }, source: { pile: 'stock', index: 0 }, target: { pile: 'waste' }, text: 'Draw from the stock' });
  });

  it('H8: draw when only drawing can help', () => {
    const hints = rankHints(board(`
      stock: AS 9d
      T0: KH
    `));
    expect(hints).toEqual([
      { action: { type: 'draw' }, rank: 'H8', source: { pile: 'stock', index: 1 }, target: { pile: 'waste' }, text: 'Draw from the stock' },
    ]);
  });

  it('H8: recycle when a pass is left and a later waste top can play', () => {
    const hints = rankHints(board(`
      waste: AS 7D
      T0: KH
      mode: draw1 vegas pass0
    `));
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ rank: 'H8', action: { type: 'recycle' }, source: { pile: 'waste', index: 0 }, target: { pile: 'stock' } });
    expect(hints[0].text).toBe('Turn the waste over into the stock');
  });
});

describe('tie-breaks', () => {
  it('H2: the source column with the most face-down cards first', () => {
    const hints = rankHints(board(`
      T0: 4c 7H
      T2: 2c 3c 7D
      T4: 8S
    `));
    expect(hints.slice(0, 2).map((h) => h.action)).toEqual([move('T2', 'T4'), move('T0', 'T4')]);
  });

  it('H2 with equal face-down counts: the lowest source column first', () => {
    const hints = rankHints(board(`
      T1: 4c 7D
      T3: 2c 7H
      T5: 8S
    `));
    expect(hints.slice(0, 2).map((h) => h.action)).toEqual([move('T1', 'T5'), move('T3', 'T5')]);
  });

  it('the lowest source column first (H4)', () => {
    const hints = rankHints(board(`
      T3: AS
      T1: AH
    `));
    expect(hints.map((h) => h.action)).toEqual([move('T1', 'F0'), move('T3', 'F0')]);
  });

  it('the lowest destination index first (H2, one unit, two columns)', () => {
    const hints = rankHints(board(`
      T0: 4c 7H
      T5: 8C
      T2: 8S
    `));
    expect(hints.map((h) => h.action)).toEqual([move('T0', 'T2'), move('T0', 'T5')]);
  });

  it('a non-empty destination before an empty one, and equivalent empty destinations collapse to the lowest', () => {
    // A King-led run with a face-down card under it may go to T2 or T4 (both empty): one hint, to T2.
    const hints = rankHints(board(`
      T0: 3c KH QS
      T1: 4c
      T3: 4d
      T5: 4h
      T6: 4s
    `));
    expect(hints.map((h) => h.action)).toEqual([move('T0', 'T2', 2)]);
    expect(hints[0].text).toBe('Move King of hearts and 1 card on it from column 1 to empty column 3');
    // An Ace with all four foundations empty: one hint, to F0.
    expect(rankHints(board('T0: AD')).map((h) => h.action)).toEqual([move('T0', 'F0')]);
  });
});

const REVERSE = `
  F1: AD 2D
  T0: 9d 3H
  T1: 3D 2C
`;

describe('pointless moves (section 5.1)', () => {
  it('P1: shuffling a run between equivalent columns', () => {
    const s = board(`
      T0: 2c 8H 7C
      T1: 8D
    `);
    expect(pointlessReason(s, move('T0', 'T1'))).toBe('P1');
    expect(rankHints(s).map((h) => h.action)).not.toContainEqual(move('T0', 'T1'));
  });

  it('P2: a King at the bottom of its column to an empty column', () => {
    expect(pointlessReason(board('T0: KH QS'), move('T0', 'T1', 2))).toBe('P2');
  });

  it('P3: the exact reverse of the previous action', () => {
    // 2C went from T0 (off 3H) onto 3D in T1. Taken alone, 2C back onto 3H would be H5
    // (it exposes 3D, which fits F1), but it is the exact reverse of the previous action.
    const s = board(REVERSE);
    expect(rankHints(s)[0]).toMatchObject({ rank: 'H5', action: move('T1', 'T0') });
    expect(isPointless(s, move('T1', 'T0'))).toBe(false);
    expect(pointlessReason(s, move('T1', 'T0'), move('T0', 'T1'))).toBe('P3');
    expect(rankHints(s, { previous: move('T0', 'T1') }).map((h) => h.action)).not.toContainEqual(move('T1', 'T0'));
  });

  it('P4: foundation to tableau; P5: foundation to foundation', () => {
    const s = board(`
      F0: AH 2H 3H
      T0: 4S
    `);
    expect(reduce(s, move('F0', 'T0'))).not.toHaveProperty('error');
    expect(pointlessReason(s, move('F0', 'T0'))).toBe('P4');
    expect(pointlessReason(s, move('F0', 'F1'))).toBe('P5');
    expect(rankHints(s)).toEqual([]);
  });

  it('draws, recycles and illegal moves are not pointless', () => {
    const s = board('stock: 2d');
    expect(isPointless(s, { type: 'draw' })).toBe(false);
    expect(isPointless(s, move('T0', 'T1'))).toBe(false);
  });
});

describe('no more useful moves (section 5.3)', () => {
  const stuck = `
    stock: 9d 10s
    waste: 9C
    F0: AH 2H 3H
    T0: KH QC
    T1: KD
    T2: QS
    mode: draw1 vegas pass1
  `;

  it('a position with only pointless moves: true, and no hint', () => {
    const s = deepFreeze(board(stuck));
    const before = clone(s);
    expect(noUsefulMoves(s)).toBe(true);
    expect(rankHints(s)).toEqual([]);
    expect(s).toEqual(before);
  });

  it('the only card move reverses the previous action: true', () => {
    const s = board(REVERSE);
    expect(noUsefulMoves(s)).toBe(false);
    expect(noUsefulMoves(s, { previous: move('T0', 'T1') })).toBe(true);
    expect(rankHints(s, { previous: move('T0', 'T1') })).toEqual([]);
  });

  it('a card deeper in the stock that would play: false (a draw is hinted)', () => {
    const s = board(stuck.replace('stock: 9d 10s', 'stock: 4h 10s'));
    expect(noUsefulMoves(s)).toBe(false);
    expect(rankHints(s).map((h) => h.rank)).toEqual(['H8']);
  });

  it('limited passes: a card reachable only after a recycle counts while a pass is left', () => {
    const layout = (pass: number) => `
      waste: 9C 10D 4H 5S
      F0: AH 2H 3H
      T0: KS
      mode: draw3 vegas pass${pass}
    `;
    // After the recycle, the first draw of three takes 9C, 10D, 4H: 4H is on top and fits F0.
    expect(noUsefulMoves(board(layout(2)))).toBe(false);
    expect(rankHints(board(layout(2))).map((h) => h.action)).toEqual([{ type: 'recycle' }]);
    // Pass 3 of 3: no recycle is left, so nothing more can come.
    expect(noUsefulMoves(board(layout(3)))).toBe(true);
    expect(rankHints(board(layout(3)))).toEqual([]);
  });

  it('a won game never reports no more useful moves', () => {
    const suit = (s: string) => 'A 2 3 4 5 6 7 8 9 10 J Q K'.split(' ').map((r) => r + s).join(' ');
    expect(noUsefulMoves(board(`F0: ${suit('C')}\nF1: ${suit('D')}\nF2: ${suit('H')}\nF3: ${suit('S')}`))).toBe(false);
  });
});

describe('hint cycling and text', () => {
  it('nextHintIndex starts at 0, steps, wraps, and gives -1 with no hint', () => {
    expect(nextHintIndex(-1, 3)).toBe(0);
    expect(nextHintIndex(0, 3)).toBe(1);
    expect(nextHintIndex(2, 3)).toBe(0);
    expect(nextHintIndex(7, 3)).toBe(0);
    expect(nextHintIndex(-1, 0)).toBe(-1);
    expect(nextHintIndex(0, 1)).toBe(0);
  });

  it('card names are spoken words', () => {
    expect(cardName({ rank: 1, suit: 'S' })).toBe('Ace of spades');
    expect(cardName({ rank: 10, suit: 'D' })).toBe('Ten of diamonds');
    expect(cardName({ rank: 12, suit: 'C' })).toBe('Queen of clubs');
  });

  it('a hint never plays its move: rankHints leaves a frozen state untouched', () => {
    const s = deepFreeze(board('waste: AS\nT0: 5c AH\nstock: 2d'));
    const before = clone(s);
    rankHints(s);
    noUsefulMoves(s);
    expect(s).toEqual(before);
  });
});
