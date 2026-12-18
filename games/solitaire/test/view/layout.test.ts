import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validate } from '../../src/engine';
import { cardMetrics, columnOffsets, computeLayout, DESIGN_COLUMN, stackHeight } from '../../src/view/layout';
import { placeCards } from '../../src/view/Board';
import { chromeFor, tableSize } from '../../src/view/SolitaireView';
import { longestColumn } from '../helpers/longest';

/** The shell's play header (48 px button, padding, border): the view gets the rest. */
const SHELL_HEADER = 57;
const viewSize = (width: number, height: number) => ({ width, height: height - SHELL_HEADER });
const table = (width: number, height: number) => {
  const size = viewSize(width, height);
  return tableSize(size, chromeFor(size));
};

/** Every size the issue names: phones (360 and up) and tablets in both orientations, a foldable's inner screen, desktops. */
const SIZES: [number, number][] = [
  [360, 640], [640, 360], [390, 844], [844, 390], [412, 915], [915, 412],
  [768, 1024], [1024, 768], [1024, 1366], [1366, 1024], [1440, 900], [900, 1440],
  [673, 841], [841, 673], [280, 653], [1920, 1080],
];

describe('card metrics (A4)', () => {
  it('is 45 x 63 at 360 px wide with margins 8 and gaps 4', () => {
    const layout = computeLayout(table(360, 640));
    expect(layout.card.width).toBe(45);
    expect(layout.card.height).toBe(63);
    expect(layout.margin).toBe(8);
    expect(layout.gap).toBe(4);
    expect(layout.arrangement).toBe('top');
  });

  it('keeps rank at least 16 px and suit at least 14 px inside the top 24 px at 360 px', () => {
    const { card } = computeLayout(table(360, 640));
    expect(card.rankFont).toBeGreaterThanOrEqual(16);
    expect(card.indexSuit).toBeGreaterThanOrEqual(14);
    expect(card.indexHeight).toBeLessThanOrEqual(24);
    expect(card.upMin).toBeGreaterThanOrEqual(24);
    expect(card.downMin).toBeGreaterThanOrEqual(4);
  });

  it('keeps the ratio 1.4 at every width (never stretched) and caps the width at 220 (#188)', () => {
    for (let w = 28; w <= 220; w += 1) expect(cardMetrics(w).height).toBe(Math.round(w * 1.4));
    expect(computeLayout({ width: 4000, height: 3000 }).card.width).toBe(220);
  });
});

describe('the longest column (acceptance: a 13-card run under six face-down cards)', () => {
  it('is a legal position', () => {
    expect(validate(longestColumn())).toBe(true);
  });

  it('fits a 360 x 640 screen without scrolling, with strips of at least 24 and 4 px', () => {
    const size = table(360, 640);
    const layout = computeLayout(size);
    const placed = placeCards(longestColumn(), layout);
    const column = placed.T6;
    expect(column).toHaveLength(19);
    const last = column[column.length - 1]!;
    expect(last.y + layout.card.height).toBeLessThanOrEqual(size.height);
    for (let i = 1; i < column.length; i += 1) {
      const strip = column[i]!.y - column[i - 1]!.y;
      expect(strip).toBeGreaterThanOrEqual(column[i - 1]!.card.faceUp ? 24 : 4);
    }
  });

  it.each(SIZES)('fits %i x %i without scrolling', (w, h) => {
    const size = table(w, h);
    const layout = computeLayout(size);
    const placed = placeCards(longestColumn(), layout);
    const last = placed.T6[placed.T6.length - 1]!;
    expect(last.y + layout.card.height).toBeLessThanOrEqual(size.height);
    // The index of every face-up card stays visible.
    for (let i = 1; i < placed.T6.length; i += 1) {
      const prev = placed.T6[i - 1]!;
      if (prev.card.faceUp) expect(placed.T6[i]!.y - prev.y).toBeGreaterThanOrEqual(layout.card.indexHeight);
    }
  });
});

describe('placement', () => {
  it.each(SIZES)('keeps every pile inside a %i x %i container, piles apart', (w, h) => {
    for (const leftHanded of [false, true]) {
      const size = table(w, h);
      const layout = computeLayout(size, { leftHanded });
      const { card } = layout;
      const rects = Object.entries(layout.piles).map(([id, p]) => ({ id, ...p }));
      for (const r of rects) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + card.width).toBeLessThanOrEqual(size.width);
        expect(r.y + card.height).toBeLessThanOrEqual(size.height);
      }
      // Base cards never overlap one another.
      for (const a of rects) {
        for (const b of rects) {
          if (a.id >= b.id) continue;
          const overlap = a.x < b.x + card.width && b.x < a.x + card.width && a.y < b.y + card.height && b.y < a.y + card.height;
          expect(overlap, `${a.id} and ${b.id} at ${w}x${h}`).toBe(false);
        }
      }
      // A draw-3 fan stays clear of the next pile in the row.
      const fanEnd = { x: layout.piles.waste.x + 2 * layout.fan.x, y: layout.piles.waste.y + 2 * layout.fan.y };
      expect(fanEnd.x).toBeGreaterThanOrEqual(0);
      expect(fanEnd.x + card.width).toBeLessThanOrEqual(size.width);
      expect(fanEnd.y + card.height).toBeLessThanOrEqual(size.height);
    }
  });

  it('mirrors only the top row for left-handed players (4.4)', () => {
    const size = table(360, 640);
    const right = computeLayout(size);
    const left = computeLayout(size, { leftHanded: true });
    expect(right.piles.stock.x).toBeLessThan(right.piles.waste.x);
    expect(left.piles.stock.x).toBeGreaterThan(left.piles.waste.x);
    expect(left.piles.F0.x).toBeLessThan(left.piles.waste.x);
    expect(right.piles.F3.x).toBeGreaterThan(right.piles.waste.x);
    for (const t of ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6'] as const) expect(left.piles[t]).toEqual(right.piles[t]);
    expect(right.fan.x).toBeGreaterThan(0);
    expect(left.fan.x).toBeLessThan(0);
    expect(left.fanIndexCorner).toBe('right');
  });

  it('uses the side arrangement on a landscape phone, and stacks on a portrait one', () => {
    expect(computeLayout(table(844, 390)).arrangement).toBe('side');
    expect(computeLayout(table(390, 844)).arrangement).toBe('top');
    expect(chromeFor(viewSize(844, 390))).toBe('rail');
    expect(chromeFor(viewSize(390, 844))).toBe('stacked');
  });
});

describe('column offsets', () => {
  const card = cardMetrics(45);

  it('uses comfortable strips when there is room', () => {
    expect(columnOffsets(card, 3, 2, 1000)).toMatchObject({ down: card.downNominal, up: card.upNominal });
  });

  it('compresses face-down strips first, then face-up strips', () => {
    const roomy = stackHeight(card, 6, 6, card.downNominal, card.upNominal);
    const downFirst = columnOffsets(card, 6, 6, roomy - 1);
    expect(downFirst.down).toBe(card.downMin);
    expect(downFirst.up).toBe(card.upNominal);
    const tight = columnOffsets(card, 6, 13, stackHeight(card, 6, 13, card.downMin, card.upMin));
    expect(tight).toMatchObject({ down: card.downMin, up: card.upMin });
  });

  it('never runs past the room it is given while a fit exists', () => {
    fc.assert(
      fc.property(fc.integer({ min: 28, max: 120 }), fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 13 }), fc.integer({ min: 0, max: 1600 }), (w, down, up, room) => {
        const c = cardMetrics(w);
        const result = columnOffsets(c, down, up, room);
        const floor = stackHeight(c, down, up, c.downFloor, c.upFloor);
        if (floor <= room) expect(result.height).toBeLessThanOrEqual(room);
        if (down + up > 1) {
          expect(result.down).toBeGreaterThanOrEqual(1);
          expect(result.up).toBeGreaterThanOrEqual(1);
        }
      }),
    );
  });
});

describe('any supported container', () => {
  // Every width from 280 px fits from 330 px tall (a 640 x 360 landscape phone's table, 564 x 303, is in SIZES above).
  it('fits the design column and keeps cards whole (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 280, max: 2560 }), fc.integer({ min: 330, max: 1600 }), fc.boolean(), (w, h, leftHanded) => {
        const layout = computeLayout({ width: w, height: h }, { leftHanded });
        const { card } = layout;
        expect(card.height).toBe(Math.round(card.width * 1.4));
        const top = layout.piles.T6.y;
        const offsets = columnOffsets(card, DESIGN_COLUMN.faceDown, DESIGN_COLUMN.faceUp, layout.bottom - top);
        expect(top + offsets.height).toBeLessThanOrEqual(h);
        expect(offsets.up).toBeGreaterThanOrEqual(card.upFloor);
      }),
    );
  });
});
