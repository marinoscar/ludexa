/**
 * The table's geometry (issue #22), a pure function of the container's size: no DOM, no
 * React. The view measures its container and calls `computeLayout`; every column then
 * asks `columnOffsets` how far apart to stack its cards.
 *
 * Rules (design record A4, A5; VISION §4.3):
 * - Seven columns across; at 360 px wide the card is 45 x 63 (margins 8, gaps 4).
 * - The card grows with the space, up to 120 px wide, always with ratio 1.4 (never stretched).
 * - The card is sized so the longest possible column (six face-down cards under a
 *   13-card run) fits the height without scrolling, with face-up strips of at least
 *   24 px and face-down strips of at least 4 px. Where that cannot hold (a landscape
 *   phone), the strips may go down to a floor that still shows the whole index.
 * - Each column starts from comfortable offsets and compresses only when it must:
 *   face-down strips first, then face-up strips.
 * - Two arrangements: `top` (stock, waste and foundations in a row above the columns)
 *   and `side` (stock and waste in a column on one side, foundations on the other, for
 *   short, wide containers). The one with the larger card wins.
 * - Left-handed mirrors the top row only (4.4): foundations left, then waste, stock far
 *   right; in `side`, the foundations go left and the stock right.
 */
import type { PileId } from '../engine/types';

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface LayoutOptions {
  /** 4.4: mirror the top row. */
  readonly leftHanded?: boolean;
}

/** Everything about one card size. Pixel values are integers. */
export interface CardMetrics {
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  /** Rank in the corner index (Bricolage Grotesque 800). A4: at least 16. */
  readonly rankFont: number;
  /** Suit glyph in the corner index. A4: at least 14. */
  readonly indexSuit: number;
  /** Height of the top strip that holds the index (rank and suit side by side). */
  readonly indexHeight: number;
  /** The large suit on the face. */
  readonly pip: number;
  /** Face-up strip: comfortable, minimum (A5: 24 at least), and the floor for short screens. */
  readonly upNominal: number;
  readonly upMin: number;
  readonly upFloor: number;
  /** Face-down strip: comfortable, minimum (A5: 4 at least), floor. */
  readonly downNominal: number;
  readonly downMin: number;
  readonly downFloor: number;
}

export type Arrangement = 'top' | 'side';

export interface BoardLayout {
  readonly arrangement: Arrangement;
  /** The container this was computed for. */
  readonly size: Size;
  readonly card: CardMetrics;
  readonly margin: number;
  readonly gap: number;
  /** Top-left corner of each pile's base card. */
  readonly piles: Readonly<Record<PileId, Point>>;
  /** Where the tableau columns may end (the bottom margin). */
  readonly bottom: number;
  /** Offset of each successive card of the waste fan (R10): sideways in `top`, downwards in `side`. */
  readonly fan: Point;
  /** The fanned waste's covered cards show their index on this side. */
  readonly fanIndexCorner: 'left' | 'right';
  /** True when the worst-case column only fits with floor strips (short screens). */
  readonly compressed: boolean;
}

export const MIN_CARD_WIDTH = 28;
/** Cards keep growing with the screen (#188, up from 120): large screens get large cards. */
export const MAX_CARD_WIDTH = 220;
/** The column a layout must always fit (the acceptance criterion): 6 face-down under a 13-card run. */
export const DESIGN_COLUMN = { faceDown: 6, faceUp: 13 } as const;
/** Below this width a short screen may use floor strips to keep cards larger. */
const COMFORT_WIDTH = 40;
/** `side` must give a card this much wider to replace `top`. */
const TOP_PREFERENCE = 1.25;

/** The card ratio (A4): height = round(width x 1.4). */
export function cardHeight(width: number): number {
  return Math.round(width * 1.4);
}

/** The metrics of a card `width` px wide. */
export function cardMetrics(width: number): CardMetrics {
  const w = Math.max(1, Math.floor(width));
  const h = cardHeight(w);
  // A4's minimum (rank 16, suit 14) from 40 px up; smaller cards (narrow folds, short
  // landscape phones) scale the index down with the card.
  const small = w < 40;
  const rankFont = small ? Math.max(12, Math.round(w * 0.4)) : Math.max(16, Math.round(w * 0.3));
  const indexSuit = small ? Math.max(10, Math.round(rankFont * 0.85)) : Math.max(14, Math.round(rankFont * 0.85));
  const indexHeight = Math.ceil(rankFont * 1.2) + Math.max(2, Math.round(w * 0.04));
  const upMin = Math.max(24, indexHeight + 2);
  const upFloor = Math.min(upMin, indexHeight);
  const downMin = Math.max(4, Math.round(h * 0.05));
  return {
    width: w,
    height: h,
    radius: Math.max(4, Math.round(w * 0.08)),
    rankFont,
    indexSuit,
    indexHeight,
    pip: Math.round(w * 0.5),
    upNominal: Math.max(28, Math.round(upMin * 1.2)),
    upMin,
    upFloor,
    downNominal: Math.max(12, Math.round(h * 0.12)),
    downMin,
    downFloor: Math.min(downMin, 3),
  };
}

/** Margin around the board: 8 on phones, more on wide containers. */
export function marginFor(containerWidth: number): number {
  return containerWidth < 600 ? 8 : containerWidth < 1100 ? 12 : 16;
}

/** Gap between columns: 4 at phone sizes, growing with the card. */
export function gapFor(cardWidth: number): number {
  return Math.min(16, Math.max(4, Math.round(cardWidth * 0.09)));
}

/** Height of a column of `faceDown` + `faceUp` cards with these strips. */
export function stackHeight(card: CardMetrics, faceDown: number, faceUp: number, down: number, up: number): number {
  if (faceDown + faceUp === 0) return card.height;
  const strips = faceUp > 0 ? faceDown * down + (faceUp - 1) * up : (faceDown - 1) * down;
  return strips + card.height;
}

type Tier = 'min' | 'floor';

function stripsFor(card: CardMetrics, tier: Tier): { down: number; up: number } {
  return tier === 'min' ? { down: card.downMin, up: card.upMin } : { down: card.downFloor, up: card.upFloor };
}

function designColumnHeight(card: CardMetrics, tier: Tier): number {
  const { down, up } = stripsFor(card, tier);
  return stackHeight(card, DESIGN_COLUMN.faceDown, DESIGN_COLUMN.faceUp, down, up);
}

function rowGapFor(gap: number): number {
  return Math.max(8, gap * 2);
}

function sideGapFor(gap: number): number {
  return Math.max(8, gap * 2);
}

/** Does a card of width `w` fit `size` in this arrangement and tier? */
function fits(size: Size, w: number, arrangement: Arrangement, tier: Tier): boolean {
  const card = cardMetrics(w);
  const m = marginFor(size.width);
  const g = gapFor(w);
  const innerH = size.height - 2 * m;
  if (arrangement === 'top') {
    if (7 * w + 6 * g + 2 * m > size.width) return false;
    return card.height + rowGapFor(g) + designColumnHeight(card, tier) <= innerH;
  }
  const s = sideGapFor(g);
  if (9 * w + 6 * g + 2 * s + 2 * m > size.width) return false;
  if (4 * card.height + 3 * g > innerH) return false;
  // Stock above the waste, whose draw-3 fan grows downwards by two face-up strips.
  if (2 * card.height + g + 2 * card.upMin > innerH) return false;
  return designColumnHeight(card, tier) <= innerH;
}

function largestWidth(size: Size, arrangement: Arrangement, tier: Tier): number {
  for (let w = MAX_CARD_WIDTH; w >= MIN_CARD_WIDTH; w -= 1) {
    if (fits(size, w, arrangement, tier)) return w;
  }
  return 0;
}

/** The width the columns alone allow (ignoring height), for the "short screen" decision. */
function widthLimit(size: Size, arrangement: Arrangement): number {
  const m = marginFor(size.width);
  for (let w = MAX_CARD_WIDTH; w >= MIN_CARD_WIDTH; w -= 1) {
    const g = gapFor(w);
    const need = arrangement === 'top' ? 7 * w + 6 * g + 2 * m : 9 * w + 6 * g + 2 * sideGapFor(g) + 2 * m;
    if (need <= size.width) return w;
  }
  return MIN_CARD_WIDTH;
}

interface Choice {
  readonly arrangement: Arrangement;
  readonly width: number;
  readonly compressed: boolean;
}

function choose(size: Size): Choice {
  const options: Choice[] = [];
  for (const arrangement of ['top', 'side'] as const) {
    const atMin = largestWidth(size, arrangement, 'min');
    const limit = widthLimit(size, arrangement);
    if (atMin >= Math.min(COMFORT_WIDTH, limit)) {
      options.push({ arrangement, width: atMin, compressed: false });
      continue;
    }
    const atFloor = largestWidth(size, arrangement, 'floor');
    if (atFloor > atMin) options.push({ arrangement, width: atFloor, compressed: true });
    else if (atMin > 0) options.push({ arrangement, width: atMin, compressed: false });
  }
  // Prefer the standard strips, then the larger card; `top` (the familiar layout) wins
  // unless `side` gives a clearly larger card (a short, wide container).
  const score = (o: Choice) => (o.arrangement === 'top' ? o.width * TOP_PREFERENCE : o.width);
  options.sort((a, b) => Number(a.compressed) - Number(b.compressed) || score(b) - score(a));
  const standard = options.filter((o) => !o.compressed);
  const best = standard.length > 0 ? standard[0] : options[0];
  // A compressed layout is only worth it when it gives a clearly larger card.
  const compressed = options.find((o) => o.compressed);
  if (best && compressed && !best.compressed && compressed.width >= best.width * 1.2) return compressed;
  return best ?? { arrangement: 'top', width: MIN_CARD_WIDTH, compressed: true };
}

/** The layout for a container of `size`. */
export function computeLayout(size: Size, options: LayoutOptions = {}): BoardLayout {
  const safe: Size = { width: Math.max(0, Math.floor(size.width)), height: Math.max(0, Math.floor(size.height)) };
  const { arrangement, width, compressed } = choose(safe);
  const card = cardMetrics(width);
  const m = marginFor(safe.width);
  const g = gapFor(card.width);
  const leftHanded = options.leftHanded === true;
  const piles: Partial<Record<PileId, Point>> = {};
  let fan: Point;
  let fanIndexCorner: 'left' | 'right' = 'left';

  if (arrangement === 'top') {
    const boardWidth = 7 * card.width + 6 * g;
    const x0 = Math.floor((safe.width - boardWidth) / 2);
    const col = (i: number) => x0 + i * (card.width + g);
    const y0 = m;
    const tableauY = y0 + card.height + rowGapFor(g);
    for (let i = 0; i < 7; i += 1) piles[`T${i}` as PileId] = { x: col(i), y: tableauY };
    const dx = Math.min(Math.floor((card.width + g) / 2), Math.round(card.width * 0.55));
    if (!leftHanded) {
      piles.stock = { x: col(0), y: y0 };
      piles.waste = { x: col(1), y: y0 };
      for (let i = 0; i < 4; i += 1) piles[`F${i}` as PileId] = { x: col(3 + i), y: y0 };
      fan = { x: dx, y: 0 };
    } else {
      for (let i = 0; i < 4; i += 1) piles[`F${i}` as PileId] = { x: col(i), y: y0 };
      piles.waste = { x: col(5), y: y0 };
      piles.stock = { x: col(6), y: y0 };
      fan = { x: -dx, y: 0 };
      fanIndexCorner = 'right';
    }
  } else {
    const s = sideGapFor(g);
    const boardWidth = 9 * card.width + 6 * g + 2 * s;
    const x0 = Math.floor((safe.width - boardWidth) / 2);
    const leftX = x0;
    const rightX = x0 + boardWidth - card.width;
    const tableauX = x0 + card.width + s;
    for (let i = 0; i < 7; i += 1) piles[`T${i}` as PileId] = { x: tableauX + i * (card.width + g), y: m };
    const stockX = leftHanded ? rightX : leftX;
    const foundationX = leftHanded ? leftX : rightX;
    piles.stock = { x: stockX, y: m };
    piles.waste = { x: stockX, y: m + card.height + g };
    for (let i = 0; i < 4; i += 1) piles[`F${i}` as PileId] = { x: foundationX, y: m + i * (card.height + g) };
    fan = { x: 0, y: card.upMin };
  }

  return {
    arrangement,
    size: safe,
    card,
    margin: m,
    gap: g,
    piles: piles as Record<PileId, Point>,
    bottom: safe.height - m,
    fan,
    fanIndexCorner,
    compressed,
  };
}

export interface ColumnOffsets {
  /** Strip of each face-down card. */
  readonly down: number;
  /** Strip of each face-up card except the top one. */
  readonly up: number;
  /** Height the column takes. */
  readonly height: number;
}

/**
 * How far apart to stack a column of `faceDown` + `faceUp` cards in `available` px:
 * comfortable strips when they fit; else face-down strips shrink first (to their
 * minimum), then face-up strips (to their minimum, then their floor), then face-down
 * strips to their floor. A column that still cannot fit shares what is left evenly
 * (never below 1 px), so it never runs off the board.
 */
export function columnOffsets(card: CardMetrics, faceDown: number, faceUp: number, available: number): ColumnOffsets {
  const result = (down: number, up: number): ColumnOffsets => ({ down, up, height: stackHeight(card, faceDown, faceUp, down, up) });
  const fitsIn = (down: number, up: number) => stackHeight(card, faceDown, faceUp, down, up) <= available;
  if (fitsIn(card.downNominal, card.upNominal)) return result(card.downNominal, card.upNominal);
  if (fitsIn(card.downMin, card.upNominal)) return result(card.downMin, card.upNominal);
  const upStrips = Math.max(0, faceUp - 1);
  // Face-down at its minimum, face-up as large as fits (never below its floor).
  for (const down of [card.downMin, card.downFloor]) {
    if (upStrips === 0) {
      if (fitsIn(down, card.upMin)) return result(down, card.upMin);
      continue;
    }
    const up = Math.min(card.upNominal, Math.floor((available - card.height - faceDown * down) / upStrips));
    if (up >= card.upFloor) return result(down, up);
  }
  // Last resort: share what is left (a position no real game reaches on a supported screen).
  const strips = faceDown + upStrips;
  const each = strips > 0 ? Math.max(1, Math.floor((available - card.height) / strips)) : 0;
  return result(Math.min(each, card.downFloor), Math.max(each, 1));
}
