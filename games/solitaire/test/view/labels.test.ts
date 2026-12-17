import { describe, expect, it } from 'vitest';
import { pileLabel } from '../../src/view/labels';
import { board } from '../helpers/board';

describe('pile labels (A7)', () => {
  it('names a column\'s face-down count and face-up cards', () => {
    const s = board('T2: 5c 6c 9S 8H');
    expect(pileLabel(s, 'T2')).toBe('Column 3: 2 face-down cards, face up Nine of spades, Eight of hearts');
    expect(pileLabel(s, 'T0')).toBe('Column 1, empty');
    expect(pileLabel(board('T0: kc QD'), 'T0')).toBe('Column 1: 1 face-down card, face up Queen of diamonds');
  });

  it('names the stock, waste and foundations', () => {
    const s = board('stock: 2c 3d\nwaste: 4h QD\nF0: AH 2H 3H 4H');
    expect(pileLabel(s, 'stock')).toBe('Stock, 2 cards');
    expect(pileLabel(s, 'waste')).toBe('Waste, 2 cards, top Queen of diamonds');
    expect(pileLabel(s, 'F0')).toBe('Hearts foundation, up to Four');
    expect(pileLabel(s, 'F1')).toBe('Foundation 2, empty');
  });

  it('tells a recyclable empty stock from one with no passes left (R12)', () => {
    expect(pileLabel(board('waste: QD'), 'stock')).toBe('Stock, empty, tap to turn the waste over');
    expect(pileLabel(board('waste: QD\nmode: vegas draw1 pass1'), 'stock')).toBe('Stock, empty, no more passes');
    expect(pileLabel(board(''), 'stock')).toBe('Stock, empty');
    expect(pileLabel(board(''), 'waste')).toBe('Waste, empty');
  });
});
