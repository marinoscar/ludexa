// @vitest-environment jsdom
/**
 * The settings sheet (issue #26): every setting is changed through the sheet as a player
 * would, and then the behaviour it names is checked on the table (one test each). Draw
 * mode and scoring never touch the game in progress; the sheet offers a new game.
 */
import { createGameServices, createRng, newGameSetup } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { useRef, useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGame, play, solitaireManifest, solitaireModule, type SolitaireGame, type SolitaireGameAction } from '../../src';
import SolitaireView, { SolitaireSettingsView } from '../../src/view';
import { placeCards } from '../../src/view/Board';
import { computeLayout } from '../../src/view/layout';
import { ACTION_HEIGHT, STATUS_HEIGHT } from '../../src/view/SolitaireView';
import { board } from '../helpers/board';

const WIDTH = 360;
const HEIGHT = 640;
let animations: { keyframes: Keyframe[] }[] = [];

beforeEach(() => {
  animations = [];
  Element.prototype.animate = function animate(keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
    animations.push({ keyframes: keyframes as Keyframe[] });
    return { finish() {}, cancel() {}, onfinish: null, oncancel: null } as unknown as Animation;
  };
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof window.requestAnimationFrame;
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
  port: InMemorySettings;
  sounds: string[];
  vibrations: unknown[];
  newGames: unknown[];
}

function mount(start: SolitaireGame, options: { settings?: Record<string, unknown>; activeMs?: boolean } = {}): Harness {
  const port = new InMemorySettings();
  for (const [k, v] of Object.entries(options.settings ?? {})) port.set(`game.solitaire.${k}`, v);
  const sounds: string[] = [];
  const vibrations: unknown[] = [];
  const newGames: unknown[] = [];
  const services = createGameServices({
    gameId: 'solitaire',
    settings: port,
    rng: createRng(1),
    audio: { play: (id) => sounds.push(id) },
    haptics: { vibrate: (p) => vibrations.push(p) },
  });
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
        <SolitaireView
          state={game}
          dispatch={dispatch}
          services={services}
          theme={solitaireManifest.theme}
          manifest={solitaireManifest}
          activeMs={options.activeMs ? () => 65_000 : undefined}
          onNewGame={(request) => newGames.push(request ?? null)}
        />
      </div>
    );
  }
  const { container } = render(<Host />);
  return { game: () => current, dispatched, container, port, sounds, vibrations, newGames };
}

function gameOf(text: string): SolitaireGame {
  const g = createGame({ seed: 1 });
  return { ...g, board: board(text), start: board(text) };
}

const stored = (h: Harness, key: string) => h.port.get(`game.solitaire.${key}`);
const pile = (h: Harness, id: string) => h.container.querySelector<HTMLElement>(`[data-pile="${id}"]`)!;
const button = (h: Harness, name: string) => within(h.container).queryByRole('button', { name });

/** Open the menu, then change one setting by its label, as a player taps it. */
function openSheet(h: Harness): HTMLElement {
  act(() => void fireEvent.click(button(h, 'Menu')!));
  return within(h.container).getByRole('dialog', { name: 'Solitaire settings' });
}
function choose(h: Harness, label: string | RegExp): void {
  const sheet = within(h.container).queryByRole('dialog', { name: 'Solitaire settings' }) ?? openSheet(h);
  act(() => void fireEvent.click(within(sheet).getByLabelText(label)));
}
function closeSheet(h: Harness): void {
  act(() => void fireEvent.click(within(within(h.container).getByRole('dialog')).getByRole('button', { name: 'Close' })));
}

const layout = computeLayout({ width: WIDTH, height: HEIGHT - STATUS_HEIGHT - ACTION_HEIGHT });
function tapCard(h: Harness, id: 'T0' | 'T1', index: number) {
  const p = placeCards(h.game().board, layout)[id].find((c) => c.index === index)!;
  const root = h.container.querySelector<HTMLElement>('[data-board]')!;
  act(() => {
    fireEvent.pointerDown(root, { pointerId: 1, pointerType: 'touch', clientX: p.x + 5, clientY: p.y + 5, button: 0 });
    fireEvent.pointerUp(root, { pointerId: 1, pointerType: 'touch', clientX: p.x + 5, clientY: p.y + 5, button: 0 });
  });
}
function key(h: Harness, k: string) {
  act(() => pile(h, 'stock').focus());
  act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: k }));
}
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

describe('the settings sheet: each setting changes what it names', () => {
  it('draw mode: saved for the next game; the game in progress keeps Draw 1 until the player starts Draw 3', () => {
    const h = mount(createGame({ seed: 7 }));
    key(h, 'd');
    const before = h.game();
    choose(h, 'Draw 3');
    expect(stored(h, 'drawMode')).toBe('draw-3');
    // Nothing reached the game: same object, still Draw 1, no action dispatched by the sheet.
    expect(h.game()).toBe(before);
    expect(h.game().board.drawMode).toBe(1);
    expect(h.dispatched).toEqual([{ type: 'draw' }]);
    const sheet = within(h.container).getByRole('dialog');
    expect(within(sheet).getByRole('status')).toHaveProperty('textContent', expect.stringContaining('applies to your next game'));
    expect(h.newGames).toEqual([]);
    // The next game opens in Draw 3.
    expect(newGameSetup(solitaireModule, { get: (k, f) => (stored(h, k) ?? f) as never, set: () => undefined }).options.drawMode).toBe(3);
    // Only the player's choice starts it: Play Draw 3 now.
    act(() => void fireEvent.click(within(sheet).getByRole('button', { name: 'Play Draw 3 now' })));
    expect(h.newGames).toEqual([{ mode: 'draw-3' }]);
    expect(within(h.container).queryByRole('dialog')).toBeNull();
  });

  it('draw mode: changing it back before starting leaves nothing pending (recovery)', () => {
    const h = mount(createGame({ seed: 7 }));
    choose(h, 'Draw 3');
    choose(h, 'Draw 1');
    expect(h.container.querySelector('[data-pending]')!.getAttribute('data-pending')).toBe('no');
    expect(button(h, 'Play Draw 3 now')).toBeNull();
  });

  it('scoring: Vegas applies to the next game; the current Standard score stays; Start a new game now asks for one in this mode', () => {
    const h = mount(createGame({ seed: 7 }));
    choose(h, 'Vegas');
    expect(stored(h, 'scoring')).toBe('vegas');
    expect(h.game().board.scoring).toBe('standard');
    expect(h.container.querySelector('[data-stat="score"]')!.textContent).toBe('Score0');
    const sheet = within(h.container).getByRole('dialog');
    act(() => void fireEvent.click(within(sheet).getByRole('button', { name: 'Start a new game now' })));
    expect(h.newGames).toEqual([{}]);
  });

  it('scoring: after a move, the sheet says starting now counts this game as a loss', () => {
    const h = mount(createGame({ seed: 7 }));
    key(h, 'd');
    choose(h, 'No score');
    expect(within(within(h.container).getByRole('dialog')).getByRole('status').textContent).toContain('counts this game as a loss');
  });

  it('Timed scoring: saved for a new Standard game; unavailable with Vegas', () => {
    const h = mount(createGame({ seed: 7 }));
    choose(h, /^Timed scoring/);
    expect(stored(h, 'timed')).toBe(true);
    expect(h.game().board.timed).toBe(false);
    choose(h, 'Vegas');
    expect(within(within(h.container).getByRole('dialog')).getByLabelText<HTMLInputElement>(/^Timed scoring/).disabled).toBe(true);
  });

  it('timer: shown by default, hidden when switched off', () => {
    const h = mount(createGame({ seed: 7 }), { activeMs: true });
    expect(h.container.querySelector('[data-stat="time"]')!.textContent).toBe('Time1:05');
    choose(h, 'Show timer');
    expect(stored(h, 'showTimer')).toBe(false);
    expect(h.container.querySelector('[data-stat="time"]')).toBeNull();
  });

  it('tap to move: on, a tap moves the card; off, a tap only picks it up', () => {
    const on = mount(gameOf('T0: 5c 9S\nT1: 10H\nstock: 2c'));
    tapCard(on, 'T0', 1);
    expect(on.game().history).toHaveLength(1);
    cleanup();
    const h = mount(gameOf('T0: 5c 9S\nT1: 10H\nstock: 2c'));
    choose(h, /^Tap to move/);
    closeSheet(h);
    expect(stored(h, 'tapToMove')).toBe(false);
    tapCard(h, 'T0', 1);
    expect(h.game().history).toHaveLength(0);
    expect(h.container.querySelectorAll('[data-ring="drop"]').length).toBeGreaterThan(0);
  });

  it('hints: off removes the Hint button and the H key shows none', () => {
    const h = mount(gameOf('T0: 5c AS\nstock: AH 9H'));
    expect(button(h, 'Hint')).not.toBeNull();
    choose(h, 'Hints');
    closeSheet(h);
    expect(button(h, 'Hint')).toBeNull();
    key(h, 'h');
    expect(h.game().hintsUsed).toBe(0);
    expect(h.container.querySelector('[data-ring="hint"]')).toBeNull();
  });

  it('letter shortcuts: off, D no longer draws', () => {
    const h = mount(gameOf('stock: 2c 9H'));
    choose(h, /^Letter shortcuts/);
    closeSheet(h);
    key(h, 'd');
    expect(h.game().history).toHaveLength(0);
  });

  it('auto-finish: the choice is saved as offer, always or off', () => {
    const h = mount(createGame({ seed: 7 }));
    expect(within(openSheet(h)).getByLabelText<HTMLInputElement>('Offer').checked).toBe(true);
    choose(h, 'Off');
    expect(stored(h, 'autoFinish')).toBe('off');
    choose(h, 'Always');
    expect(stored(h, 'autoFinish')).toBe('always');
  });

  it('table colour: the table takes the chosen colour', () => {
    const h = mount(createGame({ seed: 7 }));
    choose(h, 'Ocean blue');
    expect(h.container.querySelector<HTMLElement>('[data-solitaire]')!.style.background).toBe(rgb('#16476A'));
  });

  it('card back: face-down cards take the chosen back', () => {
    const h = mount(createGame({ seed: 7 }));
    choose(h, 'Ruby');
    const back = pile(h, 'T6').querySelector<HTMLElement>('[data-card="back"]')!;
    expect(back.style.background).toBe(rgb('#A33148'));
  });

  it('four-colour deck: diamonds turn blue', () => {
    const h = mount(gameOf('T0: 9D'));
    const ink = () => pile(h, 'T0').querySelector<HTMLElement>('[data-card="9D"]')!.style.color;
    expect(ink()).toBe(rgb('#C92A3A'));
    choose(h, 'Four-colour deck');
    expect(ink()).toBe(rgb('#1D4ED8'));
  });

  it('left-handed layout: the stock moves to the right of the foundations', () => {
    const h = mount(createGame({ seed: 7 }));
    const x = (id: string) => parseFloat(pile(h, id).style.left);
    expect(x('stock')).toBeLessThan(x('F0'));
    choose(h, 'Left-handed layout');
    expect(x('stock')).toBeGreaterThan(x('F0'));
  });

  it('sound: off by default; on, a move plays the move sound', () => {
    const h = mount(gameOf('stock: 2c 9H'));
    key(h, 'd');
    expect(h.sounds).toEqual([]);
    choose(h, 'Sound');
    closeSheet(h);
    key(h, 'd');
    expect(h.sounds).toEqual(['solitaire.move']);
  });

  it('vibration: off by default; on, a move vibrates', () => {
    const h = mount(gameOf('stock: 2c 9H'));
    key(h, 'd');
    expect(h.vibrations).toEqual([]);
    choose(h, 'Vibration');
    closeSheet(h);
    key(h, 'd');
    expect(h.vibrations).toHaveLength(1);
  });

  it('reduce motion: on, a drawn card fades in instead of travelling', () => {
    const h = mount(createGame({ seed: 7 }));
    choose(h, 'Reduce motion');
    closeSheet(h);
    animations = [];
    key(h, 'd');
    expect(animations.length).toBeGreaterThan(0);
    expect(animations.every((a) => a.keyframes.every((k) => !('transform' in k)))).toBe(true);
  });
});

describe('the sheet and the keyboard', () => {
  it('opens with focus inside, closes with Esc, and gives focus back to Menu', () => {
    const h = mount(createGame({ seed: 7 }));
    const sheet = openSheet(h);
    expect(sheet.contains(document.activeElement)).toBe(true);
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    expect(within(h.container).queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button(h, 'Menu'));
  });

  it('each control is a native radio or checkbox, so Space and the arrows work without a mouse', () => {
    const h = mount(createGame({ seed: 7 }));
    const sheet = openSheet(h);
    const radios = within(sheet).getAllByRole('radio');
    const boxes = within(sheet).getAllByRole('checkbox');
    // Draw 2, scoring 3, auto-finish 3, tables 4, backs 4; Timed, timer, tap, hints, letters, four-colour, left-handed, sound, vibration, motion.
    expect(radios).toHaveLength(16);
    expect(boxes).toHaveLength(10);
    expect(new Set(radios.map((r) => r.getAttribute('name')))).toEqual(new Set(['solitaire-draw', 'solitaire-scoring', 'solitaire-auto-finish', 'solitaire-table', 'solitaire-back']));
  });
});

describe('the sheet on the game page (SolitaireSettingsView)', () => {
  it('edits the same settings outside a game and offers no new game', () => {
    const port = new InMemorySettings();
    const settings = createGameServices({ gameId: 'solitaire', settings: port, rng: createRng(1) }).settings;
    const onClose = vi.fn();
    const { container } = render(<SolitaireSettingsView settings={settings} theme={solitaireManifest.theme} manifest={solitaireManifest} onClose={onClose} />);
    const sheet = within(container).getByRole('dialog', { name: 'Solitaire settings' });
    act(() => void fireEvent.click(within(sheet).getByLabelText('Draw 3')));
    act(() => void fireEvent.click(within(sheet).getByLabelText('Navy')));
    expect(port.get('game.solitaire.drawMode')).toBe('draw-3');
    expect(port.get('game.solitaire.cardBack')).toBe('navy');
    expect(within(sheet).getByLabelText<HTMLInputElement>('Draw 3').checked).toBe(true);
    expect(container.querySelector('[data-pending]')).toBeNull();
    act(() => void fireEvent.click(within(sheet).getByRole('button', { name: 'Close' })));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
