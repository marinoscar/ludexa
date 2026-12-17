/**
 * The table's input (issue #23; design record 4.1–4.3): tap-to-move, long-press or
 * right-click to choose a destination, drag and drop, double-tap to the foundation, and
 * the keyboard (one roving focus over the piles). It turns input into engine actions and
 * hands them to `dispatch`; the board shows the result. Animations are the board's and
 * never hold an input back: every input reads the committed position.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement } from 'react';
import type { SolitaireGame, SolitaireGameAction } from '../engine/game';
import type { PileId } from '../engine/types';
import { cardName } from '../hints/text';
import { pileCards } from '../hints/classify';
import type { Appearance } from './appearance';
import { Board, placeCards, type BoardHighlight } from './Board';
import { INITIAL_FOCUS, focusedIndex, moveFocus, normalizeFocus, type Focus, type FocusKey } from './focus';
import type { BoardLayout } from './layout';
import { Motion, type InteractionSettings } from './motion';
import { cardAt, dropTarget, foundationAction, legalTargets, moveTo, noPassesLeft, stockAction, tapTarget, unitAt, type Unit } from './moves';

/** I4: a drag starts after this much movement; shorter is a tap. */
export const DRAG_THRESHOLD = 8;
/** I3: a press this long picks the unit up without moving it. */
export const LONG_PRESS_MS = 500;
/** I5: a second tap on the same pile within this time is a double-tap. */
export const DOUBLE_TAP_MS = 300;

export interface TableProps {
  readonly game: SolitaireGame;
  readonly dispatch: (action: SolitaireGameAction) => void;
  readonly layout: BoardLayout;
  readonly appearance: Appearance;
  readonly highlight?: BoardHighlight;
  readonly settings: InteractionSettings;
  /** Reduced motion is on (OS or setting). */
  readonly reduced: boolean;
  /** Say something in the polite live region. */
  readonly announce: (text: string) => void;
  /** A refused input (for haptics and sound). */
  readonly onRefuse?: () => void;
  /** Any input on the table (it clears a hint, 5.2). */
  readonly onInput?: () => void;
  readonly onHint: () => void;
  readonly onNewGame?: () => void;
  /** Esc with nothing held: close the hint. */
  readonly onEscape: () => void;
}

interface Gesture {
  readonly pointerId: number;
  readonly x0: number;
  readonly y0: number;
  readonly pile: PileId | null;
  readonly index: number;
  started: boolean;
  longPressed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

interface Held {
  readonly unit: Unit;
  readonly board: SolitaireGame['board'];
}

type Drag = Unit & { readonly dx: number; readonly dy: number };

const LETTER = /^[a-z]$/i;

export function Table(props: TableProps): ReactElement {
  const { game, dispatch, layout, appearance, highlight, settings, reduced, announce, onRefuse, onInput, onHint, onNewGame, onEscape } = props;
  const state = game.board;
  const motion = useMemo(() => new Motion(reduced), [reduced]);
  const placed = useMemo(() => placeCards(state, layout), [state, layout]);
  const root = useRef<HTMLDivElement | null>(null);
  const [focus, setFocus] = useState<Focus>(INITIAL_FOCUS);
  const [focusWithin, setFocusWithin] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [heldState, setHeld] = useState<Held | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [refused, setRefused] = useState<{ pile: PileId; index: number; nonce: number } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ pile: PileId; time: number; moved: boolean } | null>(null);

  // A held unit lasts until the position changes.
  const held = heldState && heldState.board === state ? heldState.unit : null;
  const current = normalizeFocus(state, focus);
  const targets = useMemo(() => {
    const unit = drag ?? held;
    return unit ? legalTargets(state, unit) : [];
  }, [drag, held, state]);

  const act = useCallback(
    (action: SolitaireGameAction | null): boolean => {
      if (!action) return false;
      dispatch(action);
      return true;
    },
    [dispatch],
  );

  const refuse = useCallback(
    (pile: PileId, index: number, text?: string) => {
      const cards = pileCards(state, pile);
      const card = cards[index] ?? cards[cards.length - 1];
      setRefused((r) => ({ pile, index, nonce: (r?.nonce ?? 0) + 1 }));
      announce(text ?? (card ? `No move for ${cardName(card)}` : 'No move'));
      onRefuse?.();
    },
    [state, announce, onRefuse],
  );

  const pickUp = useCallback(
    (unit: Unit) => {
      setHeld({ unit, board: state });
      const head = pileCards(state, unit.pile)[unit.index]!;
      const n = legalTargets(state, unit).length;
      announce(`Picked up ${cardName(head)}${unit.count > 1 ? ` and ${unit.count - 1} card${unit.count > 2 ? 's' : ''}` : ''}. ${n === 0 ? 'No pile takes it.' : `${n} pile${n === 1 ? '' : 's'} can take it.`}`);
    },
    [state, announce],
  );

  /** Place the held unit on `pile`, or drop it (anything else cancels, I3). */
  const place = useCallback(
    (unit: Unit, pile: PileId | null): boolean => {
      setHeld(null);
      if (pile && act(moveTo(state, unit, pile))) return true;
      announce(pile && pile !== unit.pile ? 'Cannot place there' : 'Put back');
      return false;
    },
    [state, act, announce],
  );

  const stockTap = useCallback(() => {
    if (act(stockAction(state))) return;
    if (noPassesLeft(state)) announce('No more passes');
  }, [state, act, announce]);

  /** I1, I5: a tap (or click) on card `index` of `pile` (-1: the pile itself). */
  const tap = useCallback(
    (pile: PileId | null, index: number) => {
      const now = Date.now();
      const prev = lastTap.current;
      const double = prev !== null && prev.pile === pile && now - prev.time < DOUBLE_TAP_MS;
      if (held) {
        if (!settings.tapToMove && double && pile === held.pile) {
          setHeld(null);
          const action = foundationAction(state, held.pile);
          if (!act(action)) refuse(held.pile, held.index);
          lastTap.current = null;
          return;
        }
        if (pile === held.pile && index >= held.index) {
          setHeld(null);
          announce('Put back');
        } else place(held, pile);
        lastTap.current = { pile: pile ?? 'stock', time: now, moved: false };
        return;
      }
      if (pile === null) return;
      if (pile === 'stock') {
        stockTap();
        lastTap.current = null;
        return;
      }
      if (settings.tapToMove && double && prev.moved) {
        // I5: the first tap already moved; the second never acts on the card it exposed.
        lastTap.current = null;
        return;
      }
      // I1: a tap on a face-down card, an empty pile or the felt does nothing.
      const unit = index >= 0 ? unitAt(state, pile, index) : null;
      if (!unit) {
        lastTap.current = null;
        return;
      }
      if (!settings.tapToMove) {
        pickUp(unit);
        lastTap.current = { pile, time: now, moved: false };
        return;
      }
      const moved = act(tapTarget(state, unit));
      if (!moved) refuse(pile, unit.index);
      lastTap.current = { pile, time: now, moved };
    },
    [held, settings.tapToMove, state, act, refuse, place, announce, stockTap, pickUp],
  );

  const boardPoint = (e: { clientX: number; clientY: number }) => {
    const r = root.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** The pile and card under a pointer, from the committed position (I6), never from a travelling card. */
  const hit = (e: { clientX: number; clientY: number }): { pile: PileId | null; index: number } => {
    const p = boardPoint(e);
    return cardAt(layout, placed, p.x, p.y) ?? { pile: null, index: -1 };
  };

  const clearGesture = () => {
    const g = gesture.current;
    if (g?.timer) clearTimeout(g.timer);
    gesture.current = null;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    setKeyboard(false);
    onInput?.();
    clearGesture();
    const { pile, index } = hit(e);
    const g: Gesture = { pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, pile, index, started: false, longPressed: false, timer: null };
    if (pile && pile !== 'stock' && index >= 0) {
      g.timer = setTimeout(() => {
        const unit = unitAt(state, pile, index);
        if (!unit || gesture.current !== g || g.started) return;
        g.longPressed = true;
        pickUp(unit);
      }, LONG_PRESS_MS);
    }
    gesture.current = g;
    try {
      root.current?.setPointerCapture(e.pointerId);
    } catch {
      /* a synthetic pointer cannot be captured */
    }
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (!g.started) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (g.timer) clearTimeout(g.timer);
      g.timer = null;
      const unit = g.pile && g.index >= 0 ? unitAt(state, g.pile, g.index) : null;
      if (!unit) return;
      g.started = true;
      setHeld(null);
      setDrag({ ...unit, dx, dy });
      return;
    }
    setDrag((d) => (d ? { ...d, dx, dy } : d));
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    clearGesture();
    if (g.started) {
      const d = drag;
      setDrag(null);
      if (!d) return;
      const head = placed[d.pile].find((p) => p.index === d.index);
      if (!head) return;
      const rect = { x: head.x + d.dx, y: head.y + d.dy, width: layout.card.width, height: layout.card.height };
      const to = dropTarget(layout, placed, legalTargets(state, d), rect);
      if (!act(to ? moveTo(state, d, to) : null)) announce('Cannot place there');
      lastTap.current = null;
      return;
    }
    if (g.longPressed) return;
    tap(g.pile, g.index);
  };

  const onPointerCancel = () => {
    clearGesture();
    setDrag(null);
  };

  /** I3: right-click (and a touch long-press's context menu) picks the unit up. */
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const g = gesture.current;
    if (g?.longPressed) return;
    const { pile, index } = hit(e);
    const unit = pile && index >= 0 ? unitAt(state, pile, index) : null;
    if (unit) pickUp(unit);
  };

  // The DOM focus follows the roving focus while the board has it.
  useEffect(() => {
    if (!focusWithin || !root.current) return;
    const el = root.current.querySelector<HTMLElement>(`[data-pile="${current.pile}"]`);
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  }, [current.pile, focusWithin]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const key = e.key;
    const mod = e.ctrlKey || e.metaKey;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    setKeyboard(true);
    if (mod && !e.altKey && (key === 'z' || key === 'Z')) {
      handled();
      dispatch(e.shiftKey ? { type: 'redo' } : { type: 'undo' });
      return;
    }
    if (mod && !e.altKey && (key === 'y' || key === 'Y')) {
      handled();
      dispatch({ type: 'redo' });
      return;
    }
    if (mod || e.altKey) return;
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
      handled();
      const next = normalizeFocus(state, moveFocus(state, current, key as FocusKey, appearance.leftHanded));
      setFocus(next);
      if (next.pile === current.pile && next.index !== current.index) {
        const card = pileCards(state, next.pile)[focusedIndex(state, next)];
        if (card) announce(cardName(card));
      }
      return;
    }
    const at = focusedIndex(state, current);
    if (key === 'Enter' || key === ' ') {
      handled();
      onInput?.();
      if (e.shiftKey && key === 'Enter') {
        if (current.pile === 'stock') return stockTap();
        const unit = at >= 0 ? unitAt(state, current.pile, at) : null;
        if (unit && !act(tapTarget(state, unit))) refuse(current.pile, unit.index);
        return;
      }
      if (held) {
        if (current.pile === held.pile) {
          setHeld(null);
          announce('Put back');
        } else place(held, current.pile);
        return;
      }
      if (current.pile === 'stock') return stockTap();
      const unit = at >= 0 ? unitAt(state, current.pile, at) : null;
      if (unit) pickUp(unit);
      return;
    }
    if (key === 'Escape') {
      if (held || drag) {
        handled();
        setHeld(null);
        setDrag(null);
        clearGesture();
        announce('Put back');
        return;
      }
      onEscape();
      return;
    }
    if (!LETTER.test(key) || !settings.letterShortcuts) return;
    const letter = key.toLowerCase();
    if (letter === 'f') {
      handled();
      onInput?.();
      if (!act(foundationAction(state, current.pile)) && at >= 0) refuse(current.pile, at);
    } else if (letter === 'd') {
      handled();
      onInput?.();
      stockTap();
    } else if (letter === 'z') {
      handled();
      dispatch(e.shiftKey ? { type: 'redo' } : { type: 'undo' });
    } else if (letter === 'y') {
      handled();
      dispatch({ type: 'redo' });
    } else if (letter === 'h') {
      handled();
      onHint();
    } else if (letter === 'n' && onNewGame) {
      handled();
      onNewGame();
    }
  };

  return (
    <Board
      state={state}
      layout={layout}
      appearance={appearance}
      highlight={highlight}
      rootRef={root}
      interaction={{
        motion,
        selection: held,
        drag,
        targets,
        focus: current,
        focusVisible: focusWithin && keyboard,
        refused,
      }}
      rootProps={{
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel,
        onContextMenu,
        onKeyDown,
        onFocus: (e) => {
          setFocusWithin(true);
          const pile = (e.target as HTMLElement).dataset?.pile as PileId | undefined;
          if (pile && pile !== current.pile) setFocus({ pile, index: -1 });
        },
        onBlur: (e) => {
          if (!root.current?.contains(e.relatedTarget as Node | null)) setFocusWithin(false);
        },
        style: { touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as CSSProperties,
      }}
    />
  );
}
