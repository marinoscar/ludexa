// @vitest-environment jsdom
/**
 * The view's input and motion in a DOM (issue #23): reduced motion replaces travel with
 * a fade (the component test the issue asks for), the keyboard moves cards, taps go
 * through tap-to-move, and every move is announced.
 */
import { createGameServices, createRng } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef, useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGame, play, solitaireManifest, type SolitaireGame, type SolitaireGameAction } from '../../src';
import SolitaireView from '../../src/view';
import { placeCards } from '../../src/view/Board';
import { computeLayout } from '../../src/view/layout';
import { ACTION_HEIGHT, STATUS_HEIGHT } from '../../src/view/SolitaireView';
import { board } from '../helpers/board';

const WIDTH = 390;
const HEIGHT = 844;
let animations: { el: Element; keyframes: Keyframe[] }[] = [];
let osReduce = false;

beforeEach(() => {
  animations = [];
  osReduce = false;
  Element.prototype.animate = function animate(this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
    animations.push({ el: this, keyframes: keyframes as Keyframe[] });
    return { finish() {}, cancel() {}, onfinish: null, oncancel: null } as unknown as Animation;
  };
  window.matchMedia = ((query: string) => ({
    matches: query.includes('reduce') && osReduce,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  // jsdom has no layout: every element is the size of a 390 x 844 phone at the origin.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: HEIGHT, toJSON() {} } as DOMRect);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface Harness {
  game: () => SolitaireGame;
  dispatched: SolitaireGameAction[];
  container: HTMLElement;
}

function mount(start: SolitaireGame, settings: Record<string, unknown> = {}): Harness {
  const store = new InMemorySettings();
  for (const [k, v] of Object.entries(settings)) void store.set(`game.solitaire.${k}`, v);
  const services = createGameServices({ gameId: 'solitaire', settings: store, rng: createRng(1) });
  const dispatched: SolitaireGameAction[] = [];
  let current = start;
  function Host(): ReactElement {
    const [game, setGame] = useState(start);
    const latest = useRef(game);
    latest.current = game;
    const dispatch = (action: SolitaireGameAction) => {
      dispatched.push(action);
      const r = play(latest.current, action);
      if ('error' in r) return;
      latest.current = r.game;
      current = r.game;
      setGame(r.game);
    };
    return (
      <div style={{ height: HEIGHT, display: 'flex' }}>
        <SolitaireView state={game} dispatch={dispatch} services={services} theme={solitaireManifest.theme} manifest={solitaireManifest} />
      </div>
    );
  }
  const { container } = render(<Host />);
  return { game: () => current, dispatched, container };
}

// The board's root is at the origin in this test (getBoundingClientRect is mocked), so
// board coordinates are client coordinates.
const pile = (h: Harness, id: string) => h.container.querySelector<HTMLElement>(`[data-pile="${id}"]`)!;
const said = (h: Harness) => h.container.querySelector('[data-announce]')!.textContent!.replace(/\u200b/g, '');
const moved = () => animations.filter((a) => a.keyframes.some((k) => 'transform' in k && String(k.transform).startsWith('translate(')));
const fades = () => animations.filter((a) => a.keyframes.some((k) => 'opacity' in k));

/** The table's layout in this test's container (the view subtracts its bars). */
const layout = computeLayout({ width: WIDTH, height: HEIGHT - STATUS_HEIGHT - ACTION_HEIGHT });

function tapAt(h: Harness, x: number, y: number) {
  const root = h.container.querySelector<HTMLElement>('[data-board]')!;
  act(() => {
    fireEvent.pointerDown(root, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
    fireEvent.pointerUp(root, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
  });
}

describe('motion (A8, I7)', () => {
  it('without reduced motion, a drawn card travels from the stock', () => {
    const h = mount(createGame({ seed: 42 }));
    act(() => pile(h, 'stock').focus());
    act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: 'd' }));
    expect(h.game().board.waste).toHaveLength(1);
    expect(moved().length).toBeGreaterThan(0);
  });

  it('with the OS reduced-motion setting, no card travels: a fade at the destination', () => {
    osReduce = true;
    const h = mount(createGame({ seed: 42 }));
    act(() => pile(h, 'stock').focus());
    act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: 'd' }));
    expect(h.game().board.waste).toHaveLength(1);
    expect(moved()).toHaveLength(0);
    expect(fades().length).toBeGreaterThan(0);
  });

  it('with the game\'s own reduced-motion switch, the same; a refused card flashes instead of shaking', () => {
    const h = mount(gameOf('T0: 9S\nT1: 4D\nstock: 2c'), { reducedMotion: true });
    act(() => pile(h, 'stock').focus());
    act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: 'ArrowDown' }));
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'Enter', shiftKey: true }));
    expect(said(h)).toBe('No move for Nine of spades');
    expect(animations.every((a) => a.keyframes.every((k) => !('transform' in k)))).toBe(true);
    expect(animations.some((a) => a.keyframes.some((k) => 'boxShadow' in k))).toBe(true);
  });
});

function gameOf(text: string): SolitaireGame {
  const g = createGame({ seed: 1 });
  return { ...g, board: board(text), start: board(text) };
}

describe('the keyboard (4.3) and announcements (A7)', () => {
  it('picks up a unit with Enter and places it with Enter; the move is announced', () => {
    const h = mount(gameOf('T0: 5c 9S\nT1: 4D\nT2: 10H\nstock: 2c'));
    const stock = pile(h, 'stock');
    expect(stock.tabIndex).toBe(0);
    expect(pile(h, 'T0').tabIndex).toBe(-1);
    act(() => stock.focus());
    act(() => void fireEvent.keyDown(stock, { key: 'ArrowDown' }));
    expect(document.activeElement).toBe(pile(h, 'T0'));
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Column 1: 1 face-down card, face up Nine of spades');
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'Enter' }));
    expect(said(h)).toBe('Picked up Nine of spades. 1 pile can take it.');
    expect(h.container.querySelectorAll('[data-ring="drop"]')).toHaveLength(1);
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'ArrowRight' }));
    act(() => void fireEvent.keyDown(pile(h, 'T1'), { key: 'Enter' }));
    expect(said(h)).toBe('Cannot place there');
    // A refused place drops the unit (I3: anything else cancels); Enter on T2 now picks nothing up.
    expect(h.container.querySelectorAll('[data-ring="drop"]')).toHaveLength(0);
    expect(h.game().history).toHaveLength(0);
  });

  it('places a held unit on a legal pile and announces it with the score', () => {
    const h = mount(gameOf('T0: 5c 9S\nT2: 10H\nstock: 2c'));
    act(() => pile(h, 'stock').focus());
    act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: 'ArrowDown' }));
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: ' ' }));
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'ArrowRight' }));
    act(() => void fireEvent.keyDown(pile(h, 'T1'), { key: 'ArrowRight' }));
    act(() => void fireEvent.keyDown(pile(h, 'T2'), { key: 'Enter' }));
    expect(h.game().history.map((e) => e.action)).toEqual([{ type: 'move', from: 'T0', to: 'T2' }]);
    expect(said(h)).toBe('Nine of spades to column 3. Turned up Five of clubs. Score 5.');
  });

  it('shortcuts: D draws, F sends to the foundation, Z undoes, Shift+Z redoes, H counts a hint', () => {
    const h = mount(gameOf('T0: 5c AS\nstock: AH 9H'));
    const stock = pile(h, 'stock');
    act(() => stock.focus());
    act(() => void fireEvent.keyDown(stock, { key: 'd' }));
    expect(said(h)).toBe('Drew Nine of hearts. Score 0.');
    act(() => void fireEvent.keyDown(stock, { key: 'ArrowDown' }));
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'f' }));
    expect(h.game().board.foundations[0]).toHaveLength(1);
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'z' }));
    expect(said(h)).toBe('Undo: Ace of spades back to column 1. Score 0.');
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'Z', shiftKey: true }));
    expect(said(h)).toMatch(/^Redo: Ace of spades to the spades foundation/);
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'h' }));
    expect(h.game().hintsUsed).toBe(1);
    expect(h.container.querySelector('[data-ring="hint"]')).not.toBeNull();
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'Escape' }));
    expect(h.container.querySelector('[data-ring="hint"]')).toBeNull();
  });

  it('single-letter shortcuts can be switched off (WCAG 2.1.4)', () => {
    const h = mount(gameOf('stock: 2c 9H'), { letterShortcuts: false });
    act(() => pile(h, 'stock').focus());
    act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: 'd' }));
    expect(h.game().history).toHaveLength(0);
    act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: 'Enter' }));
    expect(h.game().history).toHaveLength(1);
  });
});

describe('taps (I1, I2, I5)', () => {
  const at = (g: SolitaireGame, pileId: 'T0' | 'T1' | 'T2' | 'stock', index: number) => {
    const p = placeCards(g.board, layout)[pileId].find((c) => c.index === index)!;
    return { x: p.x + 5, y: p.y + 5 };
  };

  it('a tap sends a card by 4.2; a second tap within 300 ms on the same pile does not move the card it exposed', () => {
    const g = gameOf('F0: AH\nT0: 3S 2H\nT1: 3D');
    const h = mount(g);
    const p = at(g, 'T0', 1);
    tapAt(h, p.x, p.y);
    expect(h.game().board.foundations[0]).toHaveLength(2);
    const q = at(h.game(), 'T0', 0);
    tapAt(h, q.x, q.y);
    expect(h.game().history).toHaveLength(1);
  });

  it('a card with no move stays and is announced', () => {
    const g = gameOf('T0: 9S\nT1: 4D');
    const h = mount(g);
    const p = at(g, 'T0', 0);
    tapAt(h, p.x, p.y);
    expect(h.game().history).toHaveLength(0);
    expect(said(h)).toBe('No move for Nine of spades');
  });

  it('fast repeated taps on the stock: each draws once, no card lost or doubled', () => {
    const g = createGame({ seed: 5 });
    const h = mount(g);
    const s = at(g, 'stock', 23);
    for (let i = 0; i < 30; i += 1) tapAt(h, s.x, s.y);
    const b = h.game().board;
    expect(b.stock.length + b.waste.length).toBe(24);
    const codes = [...b.stock, ...b.waste, ...b.tableau.flat()].map((c) => `${c.rank}${c.suit}`);
    expect(new Set(codes).size).toBe(52);
    expect(h.game().history.length).toBe(30);
  });
});
