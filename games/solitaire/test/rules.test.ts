import { describe, expect, it } from 'vitest';
import {
  type MoveRecord,
  type ReduceResult,
  type SolitaireAction,
  type SolitaireState,
  isWon,
  legalMoves,
  maxPasses,
  passesLeft,
  reduce,
} from '../src/engine';
import { clone, codes, deepFreeze, position } from './helpers/build';

function ok(r: ReduceResult): { state: SolitaireState; record: MoveRecord } {
  if ('error' in r) throw new Error(`refused: ${r.error}`);
  return { state: r.state, record: r.events[0] };
}

/** Reduce on a frozen copy and check a refusal leaves the state as it was. */
function refused(s: SolitaireState, a: SolitaireAction): string {
  const before = clone(s);
  const r = reduce(deepFreeze(s), a);
  if (!('error' in r)) throw new Error('accepted');
  expect(s).toEqual(before);
  return r.error;
}

const move = (from: string, to: string, count?: number) =>
  ({ type: 'move', from, to, ...(count !== undefined ? { count } : {}) }) as SolitaireAction;

describe('R3, R4: tableau building and runs', () => {
  it('a card goes onto a face-up card one rank higher of the opposite colour', () => {
    const s = position({ tableau: ['9S', '8H', '8C'] });
    expect(ok(reduce(s, move('T1', 'T0'))).state.tableau[0].map((c) => c.rank)).toEqual([9, 8]);
    expect(refused(s, move('T2', 'T0'))).toBe('no-build'); // same colour
    expect(refused(position({ tableau: ['9S', '7H'] }), move('T1', 'T0'))).toBe('no-build'); // rank gap
  });

  it('moves a whole run in one action, and refuses part of a non-run', () => {
    const s = position({ tableau: ['10D', 'kc JC 10H 9S 8H', 'QH'] });
    const { state, record } = ok(reduce(s, move('T1', 'T2', 4)));
    expect(codes(state.tableau[2])).toBe('QH JC 10H 9S 8H');
    expect(codes(state.tableau[1])).toBe('KC'); // auto-flipped
    expect(record).toEqual({
      kind: 'tableauToTableau',
      from: 'T1',
      to: 'T2',
      cards: ['JC', '10H', '9S', '8H'],
      flipped: 'KC',
      recycleNumber: null,
      pass: 1,
    });
    expect(ok(reduce(s, move('T1', 'T0', 2))).state.tableau[0].map((c) => c.rank)).toEqual([10, 9, 8]);
    expect(refused(s, move('T1', 'T2', 5))).toBe('face-down-card');
    expect(refused(s, move('T1', 'T2', 6))).toBe('bad-count');
    expect(refused(position({ tableau: ['QH', 'JC 9S'] }), move('T1', 'T0', 2))).toBe('not-a-run');
  });

  it('refuses onto a face-down card', () => {
    expect(refused(position({ tableau: ['9s', '8H'] }), move('T1', 'T0'))).toBe('no-build');
  });
});

describe('R5: only a King, or a King-led run, goes to an empty column', () => {
  it('accepts a King and a King-led run', () => {
    const s = position({ tableau: ['', 'qs KH QS', 'KD'], waste: 'KC', wasteFan: 1 });
    expect(codes(ok(reduce(s, move('T1', 'T0', 2))).state.tableau[0])).toBe('KH QS');
    expect(codes(ok(reduce(s, move('T2', 'T0'))).state.tableau[0])).toBe('KD');
    expect(codes(ok(reduce(s, move('waste', 'T0'))).state.tableau[0])).toBe('KC');
  });
  it('refuses any other card or run', () => {
    const s = position({ tableau: ['', 'QS', 'KH QS JD'], waste: 'QD', foundations: ['AH 2H', '', '', ''] });
    expect(refused(s, move('T1', 'T0'))).toBe('king-only');
    expect(refused(s, move('T2', 'T0', 2))).toBe('king-only');
    expect(refused(s, move('waste', 'T0'))).toBe('king-only');
    expect(refused(s, move('F0', 'T0'))).toBe('king-only');
  });
});

describe('R6: foundations', () => {
  it('an Ace starts any empty foundation; then the same suit ascends by one', () => {
    const s = position({ tableau: ['AS', '2S', '2H'], foundations: ['', 'AH', '', ''] });
    const { state, record } = ok(reduce(s, move('T0', 'F2')));
    expect(record.kind).toBe('tableauToFoundation');
    expect(codes(state.foundations[2])).toBe('AS');
    expect(codes(ok(reduce(state, move('T1', 'F2'))).state.foundations[2])).toBe('AS 2S');
    expect(codes(ok(reduce(s, move('T2', 'F1'))).state.foundations[1])).toBe('AH 2H');
    expect(refused(s, move('T1', 'F0'))).toBe('foundation-mismatch'); // not an Ace
    expect(refused(s, move('T1', 'F1'))).toBe('foundation-mismatch'); // wrong suit
  });
  it('takes one card at a time, from the waste top or a column top', () => {
    const s = position({ tableau: ['2S AH'], foundations: ['AS', '', '', ''], waste: 'AD 3C', wasteFan: 2 });
    expect(refused(s, move('T0', 'F0', 2))).toBe('bad-count'); // 2S AH is a run, but only one card goes up
    expect(refused(s, move('waste', 'F1'))).toBe('foundation-mismatch'); // 3C is the playable card, not AD
    expect(refused(s, move('waste', 'F1', 2))).toBe('bad-count');
  });
});

describe('R7: from a foundation', () => {
  it('moves only the top card, only to the tableau', () => {
    const s = position({ foundations: ['AH 2H 3H', 'AS', '', ''], tableau: ['4S', '4C', '', '3D'] });
    const { state, record } = ok(reduce(s, move('F0', 'T0')));
    expect(codes(state.tableau[0])).toBe('4S 3H');
    expect(codes(state.foundations[0])).toBe('AH 2H');
    expect(record.kind).toBe('foundationToTableau');
    expect(refused(s, move('F0', 'T0', 2))).toBe('bad-count');
    expect(refused(s, move('F1', 'F2'))).toBe('foundation-to-foundation');
    expect(refused(s, move('F0', 'T3'))).toBe('no-build');
    expect(refused(s, move('F2', 'T0'))).toBe('source-empty');
  });
});

describe('R8: auto-flip', () => {
  it('turns the exposed face-down card in the same action and records it', () => {
    const s = position({ tableau: ['8d 9c 7H', '8S'] });
    const { state, record } = ok(reduce(s, move('T0', 'T1')));
    expect(codes(state.tableau[0])).toBe('8d 9C');
    expect(record.flipped).toBe('9C');
  });
  it('does not flip when the card left is already face up, or the column empties', () => {
    expect(ok(reduce(position({ tableau: ['8C 7H', '8S'] }), move('T0', 'T1'))).record.flipped).toBeNull();
    expect(ok(reduce(position({ tableau: ['7H', '8S'] }), move('T0', 'T1'))).record.flipped).toBeNull();
  });
  it('the explicit flip turns only a face-down top card', () => {
    const s = position({ tableau: ['8d 9c', 'KS'] });
    const { state, record } = ok(reduce(s, { type: 'flip', column: 'T0' }));
    expect(codes(state.tableau[0])).toBe('8d 9C');
    expect(record).toMatchObject({ kind: 'flip', from: 'T0', to: 'T0', cards: [], flipped: '9C' });
    expect(legalMoves(s)).toContainEqual({ type: 'flip', column: 'T0' });
    expect(refused(s, { type: 'flip', column: 'T1' })).toBe('nothing-to-flip');
    expect(refused(s, { type: 'flip', column: 'T6' })).toBe('nothing-to-flip');
    expect(refused(s, { type: 'flip', column: 'X' as never })).toBe('unknown-pile');
  });
});

describe('R9: draw 1', () => {
  it('moves the top stock card face up onto the waste', () => {
    const s = position({ stock: '2c 3d 4h' });
    const { state, record } = ok(reduce(s, { type: 'draw' }));
    expect(codes(state.stock)).toBe('2c 3d');
    expect(codes(state.waste)).toBe('4H');
    expect(state.wasteFan).toBe(1);
    expect(record).toEqual({
      kind: 'draw',
      from: 'stock',
      to: 'waste',
      cards: ['4H'],
      flipped: null,
      recycleNumber: null,
      pass: 1,
    });
  });
  it('refuses on an empty stock', () => {
    expect(refused(position({ waste: '4H' }), { type: 'draw' })).toBe('stock-empty');
  });
});

describe('R10: draw 3', () => {
  it('moves up to three cards one at a time, so the third drawn is on top', () => {
    const s = position({ drawMode: 3, stock: '5s 2c 3d 4h' });
    const { state, record } = ok(reduce(s, { type: 'draw' }));
    expect(codes(state.waste)).toBe('4H 3D 2C');
    expect(record.cards).toEqual(['4H', '3D', '2C']);
    expect(state.wasteFan).toBe(3);
    const second = ok(reduce(state, { type: 'draw' })).state;
    expect(codes(second.waste)).toBe('4H 3D 2C 5S');
    expect(second.wasteFan).toBe(1);
  });
  it('only the top waste card is playable; playing it shrinks the fan', () => {
    const s = position({ drawMode: 3, waste: 'AH 7C 2S', wasteFan: 3, foundations: ['AS', '', '', ''], tableau: ['8D'] });
    expect(refused(s, move('waste', 'F1'))).toBe('foundation-mismatch');
    expect(refused(s, move('waste', 'T0'))).toBe('no-build');
    const a = ok(reduce(s, move('waste', 'F0'))).state;
    expect(a.wasteFan).toBe(2);
    const b = ok(reduce(a, move('waste', 'T0'))).state;
    expect(b.wasteFan).toBe(1);
    expect(codes(ok(reduce(b, move('waste', 'F1'))).state.foundations[1])).toBe('AH');
    expect(legalMoves(s).filter((m) => m.type === 'move' && m.from === 'waste')).toEqual([
      { type: 'move', from: 'waste', to: 'F0' },
    ]);
  });
});

describe('R11: recycle', () => {
  it('turns the waste into the stock so the next pass draws in the same order', () => {
    let s = position({ drawMode: 3, stock: '6d 5s 2c 3d 4h' });
    const firstPass: string[] = [];
    while (s.stock.length) {
      const { state, record } = ok(reduce(s, { type: 'draw' }));
      firstPass.push(...record.cards);
      s = state;
    }
    const { state, record } = ok(reduce(s, { type: 'recycle' }));
    expect(state.waste).toEqual([]);
    expect(state.stock.every((c) => !c.faceUp)).toBe(true);
    expect(state).toMatchObject({ pass: 2, recycles: 1, wasteFan: 0 });
    expect(record).toEqual({
      kind: 'recycle',
      from: 'waste',
      to: 'stock',
      cards: ['4H', '3D', '2C', '5S', '6D'],
      flipped: null,
      recycleNumber: 1,
      pass: 2,
    });
    s = state;
    const secondPass: string[] = [];
    while (s.stock.length) {
      const r = ok(reduce(s, { type: 'draw' }));
      secondPass.push(...r.record.cards);
      s = r.state;
    }
    expect(secondPass).toEqual(firstPass);
  });
  it('refuses with stock left, and with an empty stock and waste', () => {
    expect(refused(position({ stock: '2c', waste: '3D' }), { type: 'recycle' })).toBe('stock-not-empty');
    expect(refused(position({}), { type: 'recycle' })).toBe('waste-empty');
    expect(refused(position({}), { type: 'draw' })).toBe('stock-empty');
    expect(legalMoves(position({}))).toEqual([]);
  });
});

describe('R12: pass limits', () => {
  it.each([
    ['standard', 1, Infinity],
    ['standard', 3, Infinity],
    ['none', 1, Infinity],
    ['none', 3, Infinity],
    ['vegas', 1, 1],
    ['vegas', 3, 3],
  ] as const)('%s draw %i allows %d passes', (scoring, drawMode, passes) => {
    expect(maxPasses(scoring, drawMode)).toBe(passes);
  });

  it('Vegas draw 1: one pass, no recycle', () => {
    const s = position({ scoring: 'vegas', drawMode: 1, waste: '3D' });
    expect(passesLeft(s)).toBe(0);
    expect(refused(s, { type: 'recycle' })).toBe('no-passes-left');
    expect(legalMoves(s)).not.toContainEqual({ type: 'recycle' });
  });

  it('Vegas draw 3: three passes, at most two recycles', () => {
    let s = position({ scoring: 'vegas', drawMode: 3, waste: '3D 4C' });
    for (let pass = 2; pass <= 3; pass++) {
      expect(legalMoves(s)).toContainEqual({ type: 'recycle' });
      s = ok(reduce(s, { type: 'recycle' })).state;
      expect(s.pass).toBe(pass);
      while (s.stock.length) s = ok(reduce(s, { type: 'draw' })).state;
    }
    expect(refused(s, { type: 'recycle' })).toBe('no-passes-left');
  });

  it('Standard and None: unlimited recycles', () => {
    for (const scoring of ['standard', 'none'] as const) {
      let s = position({ scoring, drawMode: 1, waste: '3D' });
      for (let i = 1; i <= 50; i++) {
        const { state, record } = ok(reduce(s, { type: 'recycle' }));
        expect(record.recycleNumber).toBe(i);
        s = ok(reduce(state, { type: 'draw' })).state;
      }
      expect(s.pass).toBe(51);
    }
  });
});

describe('R13: win', () => {
  it('is won when all 52 cards are on the foundations', () => {
    const full = (suit: string) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + suit).join(' ');
    const won = position({ foundations: [full('C'), full('D'), full('H'), full('S')] });
    expect(isWon(won)).toBe(true);
    const almost = position({ foundations: [full('C'), full('D'), full('H'), full('S').replace(' KS', '')], tableau: ['KS'] });
    expect(isWon(almost)).toBe(false);
    expect(isWon(ok(reduce(almost, move('T0', 'F3'))).state)).toBe(true);
  });
});

describe('malformed actions', () => {
  const s = position({ stock: '2c', waste: '3D', tableau: ['4S'] });
  it.each([
    [{ type: 'teleport' }, 'unknown-action'],
    [null, 'unknown-action'],
    [move('waste', 'nowhere'), 'unknown-pile'],
    [move('T0', 'T0'), 'same-pile'],
    [move('T0', 'T1', 0), 'bad-count'],
    [{ type: 'move', from: 'T0', to: 'T1', count: 1.5 }, 'bad-count'],
    [move('stock', 'T0'), 'bad-source'],
    [move('waste', 'stock'), 'bad-target'],
    [move('T0', 'waste'), 'bad-target'],
    [move('T3', 'T0'), 'source-empty'],
  ])('%j is refused with %s', (action, code) => {
    expect(refused(s, action as SolitaireAction)).toBe(code);
  });
});

describe('immutability', () => {
  it('an accepted action never modifies the state it was given', () => {
    const s = deepFreeze(position({ stock: '2c 9h', waste: '3D', tableau: ['4S', 'kd qc'], foundations: ['AD 2D', '', '', ''] }));
    const before = clone(s);
    for (const a of legalMoves(s)) expect('error' in reduce(s, a)).toBe(false);
    expect(s).toEqual(before);
  });
});
