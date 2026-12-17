/**
 * The table (issue #22): stock, waste, four foundations and seven columns, placed by
 * `computeLayout`, stacked by `columnOffsets`. Rendering only: no input handling. #23
 * adds taps, drags and keyboard focus on the same elements (`data-pile`, `data-card`,
 * `data-index`), and the hint ring is drawn from the `highlight` prop.
 */
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { FOUNDATION_IDS, TABLEAU_IDS } from '../engine/cards';
import { passesLeft } from '../engine/rules';
import type { Card, PileId, SolitaireState } from '../engine/types';
import { FELT, type Appearance } from './appearance';
import { CardView, FONT_DISPLAY } from './Card';
import { columnOffsets, type BoardLayout, type Point } from './layout';
import { pileLabel } from './labels';

export interface BoardHighlight {
  /** The hint's unit: its pile and the index of its head card (bottom first). */
  readonly source?: { readonly pile: PileId; readonly index: number };
  /** The hint's destination pile. */
  readonly target?: PileId;
}

export interface BoardProps {
  readonly state: SolitaireState;
  readonly layout: BoardLayout;
  readonly appearance: Appearance;
  readonly highlight?: BoardHighlight;
}

/** Where each card of a pile goes, relative to the pile's base, and how many of a pile's cards are drawn. */
export interface PlacedCard {
  readonly card: Card;
  /** Index in the pile, bottom first. */
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

/** The cards of every pile with their positions on the board (pure; the e2e and tests read it too). */
export function placeCards(state: SolitaireState, layout: BoardLayout): Record<PileId, PlacedCard[]> {
  const { piles, card } = layout;
  const out = {} as Record<PileId, PlacedCard[]>;
  const at = (pile: PileId, cards: readonly Card[], from: number, offset: (i: number) => Point): PlacedCard[] =>
    cards.slice(from).map((c, k) => {
      const o = offset(k);
      return { card: c, index: from + k, x: piles[pile].x + o.x, y: piles[pile].y + o.y };
    });

  // The stock shows its top card only; its depth is drawn as an edge.
  out.stock = state.stock.length > 0 ? at('stock', state.stock, state.stock.length - 1, () => ({ x: 0, y: 0 })) : [];
  // R10: the cards of the latest draw still on the waste, fanned; else the top card.
  const shown = Math.max(1, Math.min(state.wasteFan, state.waste.length));
  out.waste = state.waste.length > 0 ? at('waste', state.waste, state.waste.length - shown, (k) => ({ x: layout.fan.x * k, y: layout.fan.y * k })) : [];
  FOUNDATION_IDS.forEach((id, i) => {
    const cards = state.foundations[i] ?? [];
    out[id] = cards.length > 0 ? at(id, cards, cards.length - 1, () => ({ x: 0, y: 0 })) : [];
  });
  TABLEAU_IDS.forEach((id, i) => {
    const cards = state.tableau[i] ?? [];
    const down = cards.filter((c) => !c.faceUp).length;
    const up = cards.length - down;
    const offsets = columnOffsets(card, down, up, layout.bottom - piles[id].y);
    let y = 0;
    out[id] = cards.map((c, index) => {
      const placed = { card: c, index, x: piles[id].x, y: piles[id].y + y };
      y += c.faceUp ? offsets.up : offsets.down;
      return placed;
    });
  });
  return out;
}

function EmptySlot({ layout, children, dashed }: { layout: BoardLayout; children?: ReactNode; dashed?: boolean }): ReactElement {
  const { card } = layout;
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        boxSizing: 'border-box',
        width: card.width,
        height: card.height,
        borderRadius: card.radius,
        border: `1.5px ${dashed ? 'dashed' : 'solid'} ${FELT.cardFace}`,
        opacity: 0.55,
        display: 'grid',
        placeItems: 'center',
        color: FELT.cardFace,
        fontFamily: FONT_DISPLAY,
        fontWeight: 800,
        fontSize: Math.round(card.width * 0.42),
      }}
    >
      {children}
    </div>
  );
}

/** R11, R12: the empty stock shows a recycle arrow, or a crossed circle when no pass is left. */
function StockMark({ size, canRecycle }: { size: number; canRecycle: boolean }): ReactElement {
  return canRecycle ? (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" data-mark="recycle">
      <path d="M19 12a7 7 0 1 1-2.05-4.95" fill="none" stroke={FELT.cardFace} strokeWidth={2.4} strokeLinecap="round" />
      <path d="M19.5 3.5v5h-5" fill="none" stroke={FELT.cardFace} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" data-mark="no-passes">
      <circle cx={12} cy={12} r={8.5} fill="none" stroke={FELT.cardFace} strokeWidth={2.4} />
      <path d="M6 18 18 6" stroke={FELT.cardFace} strokeWidth={2.4} strokeLinecap="round" />
    </svg>
  );
}

/** A6: the hint ring is amber, 3 px, drawn on the felt side of the card (outside it). */
function ringStyle(layout: BoardLayout, height: number, kind: 'hint' | 'target'): CSSProperties {
  const { card } = layout;
  return {
    position: 'absolute',
    left: -5,
    top: -5,
    width: card.width + 10,
    height: height + 10,
    boxSizing: 'border-box',
    borderRadius: card.radius + 4,
    border: `3px ${kind === 'hint' ? 'solid' : 'dashed'} ${FELT.token}`,
    pointerEvents: 'none',
  };
}

export function Board({ state, layout, appearance, highlight }: BoardProps): ReactElement {
  const placed = placeCards(state, layout);
  const { card } = layout;
  const corner = (pile: PileId, i: number, count: number): 'left' | 'right' =>
    pile === 'waste' && layout.fanIndexCorner === 'right' && i < count - 1 ? 'right' : 'left';

  const pile = (id: PileId, empty: ReactNode): ReactElement => {
    const cards = placed[id];
    const base = layout.piles[id];
    const last = cards[cards.length - 1];
    const height = last ? last.y - base.y + card.height : card.height;
    // The fanned waste is as wide as its fan (it may grow leftwards).
    const minX = Math.min(base.x, ...cards.map((p) => p.x));
    const maxX = Math.max(base.x, ...cards.map((p) => p.x));
    const isSource = highlight?.source?.pile === id;
    const sourceTop = isSource ? cards.find((p) => p.index === highlight!.source!.index) : undefined;
    return (
      <div
        key={id}
        role="group"
        aria-label={pileLabel(state, id)}
        data-pile={id}
        style={{ position: 'absolute', left: minX, top: base.y, width: maxX - minX + card.width, height }}
      >
        {cards.length === 0 && empty}
        {id === 'stock' && state.stock.length > 1 && (
          <div aria-hidden="true" style={{ position: 'absolute', left: 2, top: 2, width: card.width, height: card.height, borderRadius: card.radius, background: 'rgba(0, 0, 0, 0.3)' }} />
        )}
        {cards.map((p, i) => (
          <CardView
            key={`${p.card.suit}${p.card.rank}`}
            card={p.card}
            metrics={card}
            back={appearance.back}
            fourColor={appearance.fourColor}
            indexCorner={corner(id, i, cards.length)}
            style={{ left: p.x - minX, top: p.y - base.y }}
          />
        ))}
        {sourceTop && <div data-ring="hint" style={{ ...ringStyle(layout, last!.y - sourceTop.y + card.height, 'hint'), left: sourceTop.x - minX - 5, top: sourceTop.y - base.y - 5 }} />}
        {highlight?.target === id && <div data-ring="target" style={{ ...ringStyle(layout, height, 'target'), left: (last ? last.x : base.x) - minX - 5 }} />}
      </div>
    );
  };

  const markSize = Math.round(card.width * 0.55);
  return (
    <div
      data-board
      data-arrangement={layout.arrangement}
      role="group"
      aria-label="Solitaire table"
      style={{ position: 'relative', width: layout.size.width, height: layout.size.height }}
    >
      {pile(
        'stock',
        <EmptySlot layout={layout}>{state.waste.length > 0 && <StockMark size={markSize} canRecycle={passesLeft(state) > 0} />}</EmptySlot>,
      )}
      {pile('waste', <EmptySlot layout={layout} dashed />)}
      {FOUNDATION_IDS.map((id) => pile(id, <EmptySlot layout={layout}>A</EmptySlot>))}
      {TABLEAU_IDS.map((id) => pile(id, <EmptySlot layout={layout} dashed>K</EmptySlot>))}
    </div>
  );
}
