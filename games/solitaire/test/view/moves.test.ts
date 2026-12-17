import { describe, expect, it } from 'vitest';
import { createGame } from '../../src';
import { placeCards } from '../../src/view/Board';
import { computeLayout } from '../../src/view/layout';
import { cardAt, dropTarget, foundationAction, hitRegion, legalTargets, noPassesLeft, pileAt, stockAction, tapAction, tapTarget, unitAt } from '../../src/view/moves';
import { board } from '../helpers/board';

describe('the unit a touched card heads (R4)', () => {
  it('a face-up column card heads the run on top of it; face-down cards and the stock are not units', () => {
    const s = board('T0: kc 9S 8H 7C\nstock: 2c\nwaste: 4h QD\nF0: AH 2H');
    expect(unitAt(s, 'T0', 1)).toEqual({ pile: 'T0', index: 1, count: 3 });
    expect(unitAt(s, 'T0', 3)).toEqual({ pile: 'T0', index: 3, count: 1 });
    expect(unitAt(s, 'T0', 0)).toBeNull();
    expect(unitAt(s, 'stock', 0)).toBeNull();
    expect(unitAt(s, 'waste', 1)).toEqual({ pile: 'waste', index: 1, count: 1 });
    expect(unitAt(s, 'waste', 0)).toBeNull(); // covered: only the top waste card plays
    expect(unitAt(s, 'F0', 1)).toEqual({ pile: 'F0', index: 1, count: 1 });
    expect(unitAt(s, 'T3', 0)).toBeNull();
  });
});

describe('tap-to-move priority (4.2)', () => {
  it('1. the foundation first, for a single card', () => {
    const s = board('F2: AS\nT0: 3H 2S\nT1: 3D');
    expect(tapAction(s, 'T0', 1)).toEqual({ type: 'move', from: 'T0', to: 'F2' });
  });

  it('an Ace goes to the lowest empty foundation', () => {
    const s = board('F0: AH\nwaste: AC');
    expect(tapAction(s, 'waste', 0)).toEqual({ type: 'move', from: 'waste', to: 'F1' });
  });

  it('2. a move that reveals a face-down card, a non-empty column before an empty one', () => {
    const s = board('T0: 9c KD\nT4: 5h 6h\nT6: 2c');
    // KD reveals 9c: only the empty columns take it; the lowest index wins.
    expect(tapAction(s, 'T0', 1)).toEqual({ type: 'move', from: 'T0', to: 'T1' });
    const r = board('T0: 9c 7D\nT3: 8S\nT5: 8C\nT1: KH');
    expect(tapAction(r, 'T0', 1)).toEqual({ type: 'move', from: 'T0', to: 'T3' });
  });

  it('3. onto a non-empty column when nothing is revealed', () => {
    const s = board('T0: 9S 7D\nT2: 8C\nT6: 8S');
    // 7D's run is under 9S (face up): no reveal; T2 is the lowest non-empty.
    expect(tapAction(s, 'T0', 1)).toEqual({ type: 'move', from: 'T0', to: 'T2' });
  });

  it('4. a King to an empty column, but not one already at its column\'s bottom', () => {
    expect(tapAction(board('waste: KH\nT0: 5c'), 'waste', 0)).toEqual({ type: 'move', from: 'waste', to: 'T1' });
    expect(tapAction(board('T0: KH QS\nT2: 5c'), 'T0', 0)).toBeNull();
  });

  it('runs move as a whole; no target gives null (the card shakes, I2)', () => {
    const s = board('T0: 5c 9S 8H\nT3: 10D');
    expect(tapAction(s, 'T0', 1)).toEqual({ type: 'move', from: 'T0', to: 'T3', count: 2 });
    expect(tapAction(board('T0: 9S\nT1: 4D'), 'T0', 0)).toBeNull();
  });

  it('a tap never picks a face-down card, a covered waste card or an empty pile', () => {
    const s = board('T0: 5c 4H\nwaste: 3S 2D\nF0: AD');
    expect(tapAction(s, 'T0', 0)).toBeNull();
    expect(tapAction(s, 'waste', 0)).toBeNull();
    expect(tapAction(s, 'T5', -1)).toBeNull();
    expect(tapTarget(s, { pile: 'waste', index: 1, count: 1 })).toEqual({ type: 'move', from: 'waste', to: 'F0' });
  });
});

describe('the stock (R9–R12) and the foundation shortcut (I5)', () => {
  it('draws, recycles, or does nothing', () => {
    expect(stockAction(board('stock: 2c'))).toEqual({ type: 'draw' });
    expect(stockAction(board('waste: QD'))).toEqual({ type: 'recycle' });
    expect(stockAction(board(''))).toBeNull();
    const none = board('waste: QD\nmode: vegas draw1 pass1');
    expect(stockAction(none)).toBeNull();
    expect(noPassesLeft(none)).toBe(true);
    expect(noPassesLeft(board('waste: QD'))).toBe(false);
    expect(tapAction(board('stock: 2c'), 'stock', 0)).toEqual({ type: 'draw' });
  });

  it('sends the top card to its foundation, or null', () => {
    expect(foundationAction(board('F1: AD\nT2: 9c 2D'), 'T2')).toEqual({ type: 'move', from: 'T2', to: 'F1' });
    expect(foundationAction(board('waste: AS'), 'waste')).toEqual({ type: 'move', from: 'waste', to: 'F0' });
    expect(foundationAction(board('T2: 3D'), 'T2')).toBeNull();
    expect(foundationAction(board('F0: AS'), 'F0')).toBeNull();
    expect(foundationAction(board('stock: AS'), 'stock')).toBeNull();
  });

  it('lists every pile that takes a unit', () => {
    const s = board('waste: AS\nT1: 2D\nT4: 2H');
    expect(legalTargets(s, { pile: 'waste', index: 0, count: 1 })).toEqual(['F0', 'F1', 'F2', 'F3', 'T1', 'T4']);
  });
});

describe('hit regions and drops (I4, I6)', () => {
  const layout = computeLayout({ width: 360, height: 495 });
  const s = createGame({ seed: 42 }).board;
  const placed = placeCards(s, layout);

  it('a column answers from its top to the bottom of the board, half a gap wider on each side', () => {
    const r = hitRegion(layout, placed, 'T3');
    expect(r.x).toBe(layout.piles.T3.x - layout.gap / 2);
    expect(r.width).toBe(layout.card.width + layout.gap);
    expect(r.y + r.height).toBeGreaterThanOrEqual(layout.bottom);
    expect(r.width).toBeGreaterThanOrEqual(48); // A5: about 49 px at 360 px
  });

  it('finds the topmost card under a point, and the pile below the last card', () => {
    const top = placed.T6[placed.T6.length - 1]!;
    expect(cardAt(layout, placed, top.x + 5, top.y + 5)).toEqual({ pile: 'T6', index: 6 });
    const under = placed.T6[2]!;
    expect(cardAt(layout, placed, under.x + 5, under.y + 1)).toEqual({ pile: 'T6', index: 2 });
    expect(cardAt(layout, placed, top.x + 5, layout.bottom - 2)).toEqual({ pile: 'T6', index: -1 });
    expect(cardAt(layout, placed, layout.piles.stock.x + 5, layout.piles.stock.y + 5)).toEqual({ pile: 'stock', index: 23 });
    expect(pileAt(layout, placed, -50, -50)).toBeNull();
  });

  it('drops on the legal pile the dragged card overlaps most; nothing when it overlaps none', () => {
    const { width, height } = layout.card;
    const t2 = layout.piles.T2;
    const t3 = layout.piles.T3;
    const nearT3 = { x: t3.x - width * 0.3, y: t3.y + 20, width, height };
    expect(dropTarget(layout, placed, ['T2', 'T3'], nearT3)).toBe('T3');
    expect(dropTarget(layout, placed, ['T2'], nearT3)).toBe('T2');
    expect(dropTarget(layout, placed, ['F3'], { x: t2.x, y: t2.y + 200, width, height })).toBeNull();
  });
});
