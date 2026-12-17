import { describe, expect, it } from 'vitest';
import { createGame, play, type SolitaireGame, type SolitaireGameAction } from '../../src';
import { codeName, describeChange, describeRecord, describeUndo } from '../../src/view/announce';
import { focusedIndex, moveFocus, normalizeFocus, topRowSlots } from '../../src/view/focus';
import { board } from '../helpers/board';

describe('keyboard focus (4.3)', () => {
  const s = board('T0: 5c 9S 8H\nT1: 4D\nT6: 2c KH');

  it('Left and Right walk a row and stop at the ends', () => {
    expect(moveFocus(s, { pile: 'stock', index: -1 }, 'ArrowLeft')).toEqual({ pile: 'stock', index: -1 });
    expect(moveFocus(s, { pile: 'stock', index: -1 }, 'ArrowRight')).toEqual({ pile: 'waste', index: -1 });
    expect(moveFocus(s, { pile: 'waste', index: -1 }, 'ArrowRight')).toEqual({ pile: 'F0', index: -1 });
    expect(moveFocus(s, { pile: 'F3', index: -1 }, 'ArrowRight')).toEqual({ pile: 'F3', index: -1 });
    expect(moveFocus(s, { pile: 'T6', index: -1 }, 'ArrowRight')).toEqual({ pile: 'T6', index: -1 });
    expect(moveFocus(s, { pile: 'T3', index: -1 }, 'ArrowLeft')).toEqual({ pile: 'T2', index: -1 });
  });

  it('Down goes from the top row to the column below; Up through face-up cards, then up', () => {
    expect(moveFocus(s, { pile: 'stock', index: -1 }, 'ArrowDown').pile).toBe('T0');
    expect(moveFocus(s, { pile: 'waste', index: -1 }, 'ArrowDown').pile).toBe('T1');
    expect(moveFocus(s, { pile: 'F0', index: -1 }, 'ArrowDown').pile).toBe('T3');
    expect(moveFocus(s, { pile: 'F3', index: -1 }, 'ArrowDown').pile).toBe('T6');
    // T0: 5c (down), 9S, 8H: from the top card Up goes to 9S, then to the stock.
    const up1 = moveFocus(s, { pile: 'T0', index: -1 }, 'ArrowUp');
    expect(up1).toEqual({ pile: 'T0', index: 1 });
    expect(focusedIndex(s, up1)).toBe(1);
    expect(moveFocus(s, up1, 'ArrowUp')).toEqual({ pile: 'stock', index: -1 });
    expect(moveFocus(s, up1, 'ArrowDown')).toEqual({ pile: 'T0', index: 2 });
    expect(moveFocus(s, { pile: 'T2', index: -1 }, 'ArrowUp')).toEqual({ pile: 'waste', index: -1 });
    expect(moveFocus(s, { pile: 'T4', index: -1 }, 'ArrowUp')).toEqual({ pile: 'F1', index: -1 });
  });

  it('mirrors the top row for the left-handed layout (4.4)', () => {
    expect(topRowSlots(true)).toEqual(['F0', 'F1', 'F2', 'F3', null, 'waste', 'stock']);
    expect(moveFocus(s, { pile: 'stock', index: -1 }, 'ArrowDown', true).pile).toBe('T6');
    expect(moveFocus(s, { pile: 'stock', index: -1 }, 'ArrowLeft', true).pile).toBe('waste');
    expect(moveFocus(s, { pile: 'T4', index: -1 }, 'ArrowUp', true).pile).toBe('waste');
    expect(moveFocus(s, { pile: 'T1', index: -1 }, 'ArrowUp', true).pile).toBe('F1');
  });

  it('a focus on a card that is gone falls back to the top', () => {
    expect(normalizeFocus(board('T0: 9S'), { pile: 'T0', index: 1 })).toEqual({ pile: 'T0', index: -1 });
    expect(normalizeFocus(s, { pile: 'T0', index: 1 })).toEqual({ pile: 'T0', index: 1 });
    expect(focusedIndex(board(''), { pile: 'T0', index: -1 })).toBe(-1);
  });
});

describe('announcements (A7)', () => {
  const step = (g: SolitaireGame, a: SolitaireGameAction) => {
    const r = play(g, a);
    if ('error' in r) throw new Error(r.error);
    return r.game;
  };

  it('names cards and moves', () => {
    expect(codeName('10H')).toBe('Ten of hearts');
    expect(codeName('QD')).toBe('Queen of diamonds');
    expect(codeName('AS')).toBe('Ace of spades');
    const base = { flipped: null, recycleNumber: null, pass: 1 } as const;
    expect(describeRecord({ ...base, kind: 'tableauToFoundation', from: 'T1', to: 'F2', cards: ['7H'] })).toBe('Seven of hearts to the hearts foundation');
    expect(describeRecord({ ...base, kind: 'tableauToTableau', from: 'T1', to: 'T3', cards: ['9S', '8H'], flipped: 'KC' })).toBe(
      'Nine of spades and 1 card to column 4. Turned up King of clubs',
    );
    expect(describeRecord({ ...base, kind: 'draw', from: 'stock', to: 'waste', cards: ['2C', '5D', 'QD'] })).toBe('Drew Two of clubs, Five of diamonds and Queen of diamonds');
    expect(describeRecord({ ...base, kind: 'recycle', from: 'waste', to: 'stock', cards: ['2C'], recycleNumber: 1, pass: 2 })).toBe('Stock refilled, pass 2');
    expect(describeUndo({ ...base, kind: 'tableauToFoundation', from: 'T1', to: 'F2', cards: ['7H'] })).toBe('Seven of hearts back to column 2');
    expect(describeUndo({ ...base, kind: 'draw', from: 'stock', to: 'waste', cards: ['QD'] })).toBe('Queen of diamonds back to the stock');
  });

  it('describes a move, an undo and a redo from the game before and after, with the score', () => {
    const g0 = createGame({ seed: 42 });
    const g1 = step(g0, { type: 'draw' });
    const drawn = g1.board.waste[0]!;
    expect(describeChange(g0, g1, '0')).toMatch(/^Drew \w+ of \w+\. Score 0\.$/);
    const g2 = step(g1, { type: 'undo' });
    expect(describeChange(g1, g2)).toBe(`Undo: ${codeName(`${['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'][drawn.rank]}${drawn.suit}`)} back to the stock.`);
    const g3 = step(g2, { type: 'redo' });
    expect(describeChange(g2, g3)).toMatch(/^Redo: Drew /);
  });

  it('says nothing for a hint shown or an unchanged game', () => {
    const g0 = createGame({ seed: 42 });
    expect(describeChange(g0, g0)).toBeNull();
    expect(describeChange(g0, step(g0, { type: 'hint' }))).toBeNull();
    expect(describeChange(g0, createGame({ seed: 43 }))).toBeNull();
  });
});
