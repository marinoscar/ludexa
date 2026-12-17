/**
 * The table (issue #22): stock, waste, four foundations and seven columns, placed by
 * `computeLayout`, stacked by `columnOffsets`. Rendering and motion only: the view reads
 * input on the same elements (`data-pile`, `data-card`, `data-index`, #23) and passes
 * what to show back in `interaction`: the picked or dragged unit, the drop targets, the
 * keyboard focus, a refused card. The hint ring is drawn from the `highlight` prop.
 */
import { useLayoutEffect, useRef, type CSSProperties, type HTMLAttributes, type ReactElement, type ReactNode, type Ref } from 'react';
import { FOUNDATION_IDS, TABLEAU_IDS } from '../engine/cards';
import { passesLeft } from '../engine/rules';
import type { Card, PileId, SolitaireState } from '../engine/types';
import { FELT, type Appearance } from './appearance';
import { CardView, FONT_DISPLAY } from './Card';
import { columnOffsets, type BoardLayout, type Point } from './layout';
import { cardName } from '../hints/text';
import { focusedIndex, type Focus } from './focus';
import { pileLabel } from './labels';
import type { Motion } from './motion';

export interface BoardHighlight {
  /** The hint's unit: its pile and the index of its head card (bottom first). */
  readonly source?: { readonly pile: PileId; readonly index: number };
  /** The hint's destination pile. */
  readonly target?: PileId;
}

/** A unit on the table: its pile and the index of its head card. */
export interface UnitRef {
  readonly pile: PileId;
  readonly index: number;
}

/** What the input layer asks the board to show (#23). All optional: absent, the board is still. */
export interface BoardInteraction {
  /** Animations on (travel, fades, the refusal shake). Absent: nothing animates. */
  readonly motion?: Motion;
  /** I3 / Enter: the unit picked up, waiting for a destination. */
  readonly selection?: UnitRef | null;
  /** I4: the unit being dragged and how far it is from home. */
  readonly drag?: (UnitRef & { readonly dx: number; readonly dy: number }) | null;
  /** The legal destinations of the picked or dragged unit: the drop-target outline (dashed Muted). */
  readonly targets?: readonly PileId[];
  /** 4.3: the roving focus (the piles become focusable, one tab stop). */
  readonly focus?: Focus;
  /** Draw the focus ring (the board has keyboard focus). */
  readonly focusVisible?: boolean;
  /** I2: a card with no move; a new `nonce` shakes it again. */
  readonly refused?: (UnitRef & { readonly nonce: number }) | null;
}

export interface BoardProps {
  readonly state: SolitaireState;
  readonly layout: BoardLayout;
  readonly appearance: Appearance;
  readonly highlight?: BoardHighlight;
  readonly interaction?: BoardInteraction;
  /** Handlers and attributes for the board's root (the view's pointer and key input). */
  readonly rootProps?: HTMLAttributes<HTMLDivElement>;
  readonly rootRef?: Ref<HTMLDivElement>;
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

const codeOf = (c: Card) => `${c.rank}${c.suit}`;

/** Where every card is (rendered or under a pile's top card), for motion. */
function positionsOf(state: SolitaireState, placed: Record<PileId, PlacedCard[]>, layout: BoardLayout): Map<string, Point> {
  const out = new Map<string, Point>();
  const all: [PileId, readonly Card[]][] = [
    ['stock', state.stock],
    ['waste', state.waste],
    ...FOUNDATION_IDS.map((id, i): [PileId, readonly Card[]] => [id, state.foundations[i] ?? []]),
    ...TABLEAU_IDS.map((id, i): [PileId, readonly Card[]] => [id, state.tableau[i] ?? []]),
  ];
  for (const [pile, cards] of all) {
    const shown = placed[pile];
    const fallback = shown[0] ?? layout.piles[pile];
    for (const c of cards) out.set(codeOf(c), fallback);
    for (const p of shown) out.set(codeOf(p.card), { x: p.x, y: p.y });
  }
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

/** A6: rings drawn on the felt side of a card (outside it), different in shape as well as colour. */
type RingKind = 'hint' | 'target' | 'drop' | 'selected' | 'focus';
const RING: Record<RingKind, string> = {
  hint: `3px solid ${FELT.token}`,
  target: `3px dashed ${FELT.token}`,
  drop: `3px dashed ${FELT.muted}`,
  selected: `5px double ${FELT.muted}`,
  focus: `3px solid ${FELT.text}`,
};

function ringStyle(layout: BoardLayout, height: number, kind: RingKind): CSSProperties {
  const { card } = layout;
  return {
    position: 'absolute',
    left: -5,
    top: -5,
    width: card.width + 10,
    height: height + 10,
    boxSizing: 'border-box',
    borderRadius: card.radius + 4,
    border: RING[kind],
    pointerEvents: 'none',
    zIndex: kind === 'focus' ? 31 : kind === 'selected' ? 29 : undefined,
  };
}

export function Board({ state, layout, appearance, highlight, interaction = {}, rootProps, rootRef }: BoardProps): ReactElement {
  const placed = placeCards(state, layout);
  const { card } = layout;
  const { motion, selection, drag, targets = [], focus, focusVisible, refused } = interaction;
  const els = useRef(new Map<string, HTMLDivElement>());
  const before = useRef<{ state: SolitaireState; layout: BoardLayout; positions: Map<string, Point>; drag: BoardInteraction['drag'] } | null>(null);

  // I7, A8: after a change, each card that moved travels from where it was (a dropped
  // card from where it was dropped); the state is already committed. A resize never animates.
  useLayoutEffect(() => {
    const positions = positionsOf(state, placed, layout);
    const prev = before.current;
    before.current = { state, layout, positions, drag };
    if (!motion || !prev || prev.layout !== layout || drag) return;
    const ended = prev.drag;
    if (prev.state === state && !ended) return;
    motion.finishAll();
    const endedCodes = new Set<string>();
    if (ended) {
      const cards = ended.pile === 'stock' ? [] : pileOf(prev.state, ended.pile);
      for (const c of cards.slice(ended.index)) endedCodes.add(codeOf(c));
    }
    for (const [code, el] of els.current) {
      const now = positions.get(code);
      let from = prev.positions.get(code);
      if (!now || !from) continue;
      if (ended && endedCodes.has(code)) from = { x: from.x + ended.dx, y: from.y + ended.dy };
      const dx = from.x - now.x;
      const dy = from.y - now.y;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      motion.travel(el, dx, dy);
    }
    // R8: a tableau card turned face up by this change (auto-flip) flips in place.
    const wasDown = new Set(prev.state.tableau.flat().filter((c) => !c.faceUp).map(codeOf));
    for (const c of state.tableau.flat()) {
      if (!c.faceUp || !wasDown.has(codeOf(c))) continue;
      const el = els.current.get(codeOf(c));
      if (el) motion.flip(el);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `placed` derives from state and layout
  }, [state, layout, drag, motion]);

  // I2: shake (reduced motion: flash) the refused unit.
  useLayoutEffect(() => {
    if (!motion || !refused) return;
    const cards = refused.pile === 'stock' ? state.stock.slice(-1) : pileOf(state, refused.pile).slice(Math.max(0, refused.index));
    for (const c of cards) {
      const el = els.current.get(codeOf(c));
      if (el) motion.refuse(el);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new refusal shakes
  }, [refused?.nonce]);

  const corner = (pile: PileId, i: number, count: number): 'left' | 'right' =>
    pile === 'waste' && layout.fanIndexCorner === 'right' && i < count - 1 ? 'right' : 'left';
  const setEl = (code: string) => (el: HTMLDivElement | null) => {
    if (el) els.current.set(code, el);
    else els.current.delete(code);
  };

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
    const selectedTop = selection?.pile === id ? cards.find((p) => p.index === selection.index) : undefined;
    const dragging = drag?.pile === id ? drag : null;
    const focused = focus?.pile === id;
    const fIndex = focused ? focusedIndex(state, focus) : -1;
    const focusCard = focused ? (cards.find((p) => p.index === fIndex) ?? last) : undefined;
    const deeper = focused && last !== undefined && focusCard !== undefined && focusCard !== last;
    const label = pileLabel(state, id) + (deeper ? `. Focused: ${cardName(focusCard.card)}` : '');
    const ringAt = (p: PlacedCard | undefined, kind: RingKind, h: number) => (
      <div data-ring={kind} style={{ ...ringStyle(layout, h, kind), left: (p ? p.x : base.x) - minX - 5, top: (p ? p.y : base.y) - base.y - 5 }} />
    );
    return (
      <div
        key={id}
        role="group"
        aria-label={label}
        data-pile={id}
        data-focus-index={focused ? fIndex : undefined}
        tabIndex={focus ? (focused ? 0 : -1) : undefined}
        style={{ position: 'absolute', left: minX, top: base.y, width: maxX - minX + card.width, height, outline: 'none' }}
      >
        {cards.length === 0 && empty}
        {id === 'stock' && state.stock.length > 1 && (
          <div aria-hidden="true" style={{ position: 'absolute', left: 2, top: 2, width: card.width, height: card.height, borderRadius: card.radius, background: 'rgba(0, 0, 0, 0.3)' }} />
        )}
        {cards.map((p, i) => {
          const moving = dragging !== null && p.index >= dragging.index;
          const raised = focusVisible && deeper && p === focusCard;
          const style: CSSProperties = { left: p.x - minX, top: p.y - base.y };
          if (moving) Object.assign(style, { transform: `translate(${dragging.dx}px, ${dragging.dy}px)`, zIndex: 40, boxShadow: '0 8px 18px rgba(0, 0, 0, 0.45)' });
          else if (raised) style.zIndex = 30;
          return (
            <CardView
              key={`${p.card.suit}${p.card.rank}`}
              card={p.card}
              metrics={card}
              back={appearance.back}
              fourColor={appearance.fourColor}
              indexCorner={corner(id, i, cards.length)}
              index={p.index}
              elementRef={setEl(codeOf(p.card))}
              style={style}
            />
          );
        })}
        {sourceTop && <div data-ring="hint" style={{ ...ringStyle(layout, last!.y - sourceTop.y + card.height, 'hint'), left: sourceTop.x - minX - 5, top: sourceTop.y - base.y - 5 }} />}
        {highlight?.target === id && <div data-ring="target" style={{ ...ringStyle(layout, height, 'target'), left: (last ? last.x : base.x) - minX - 5 }} />}
        {selectedTop && !dragging && ringAt(selectedTop, 'selected', last!.y - selectedTop.y + card.height)}
        {targets.includes(id) && ringAt(last, 'drop', card.height)}
        {focused && focusVisible && ringAt(focusCard, 'focus', card.height)}
      </div>
    );
  };

  const markSize = Math.round(card.width * 0.55);
  return (
    <div
      {...rootProps}
      ref={rootRef}
      data-board
      data-arrangement={layout.arrangement}
      role="group"
      aria-label="Solitaire table"
      style={{ position: 'relative', width: layout.size.width, height: layout.size.height, isolation: 'isolate', ...rootProps?.style }}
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

function pileOf(state: SolitaireState, id: PileId): readonly Card[] {
  if (id === 'stock') return state.stock;
  if (id === 'waste') return state.waste;
  const i = Number(id.slice(1));
  return id.startsWith('F') ? (state.foundations[i] ?? []) : (state.tableau[i] ?? []);
}
