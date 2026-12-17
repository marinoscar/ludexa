// @vitest-environment jsdom
/**
 * Auto-finish, the win and the results screen in a DOM (issue #24): Finish is offered
 * only when the win is certain, it wins at once (every move dispatched before anything
 * moves) and plays the cards back one by one; skipping lands on the same state and score;
 * the win is announced assertively; the celebration can be skipped and is never shown
 * with reduced motion; the results screen shows the outcome, the score breakdown, time,
 * moves, hints, personal best, streak, and its three actions.
 */
import { createGameServices, createRng, type GameResultRecord } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { useRef, useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameFromBoard, isWon, play, solitaireManifest, type SolitaireGame, type SolitaireGameAction, type SolitaireResult } from '../../src';
import SolitaireView from '../../src/view';
import { AUTO_FINISH_STEP_MS } from '../../src/view/motion';
import { CELEBRATION_MS } from '../../src/view/Results';
import { board } from '../helpers/board';

const WIDTH = 360;
const HEIGHT = 640;
let animations: { el: Element; keyframes: Keyframe[] }[] = [];
let osReduce = false;

const ENDGAME = `
  F0: AC 2C 3C
  F1: AD 2D 3D 4D
  F2: AH 2H
  F3: AS 2S 3S
  T0: KC QH JC 10H 9C 8H 7C 6H 5C 4H
  T1: KD QS JD 10S 9D 8S 7D 6S 5D 4S
  T2: KH QC JH 10C 9H 8C 7H 6C 5H 4C 3H
  T3: KS QD JS 10D 9S 8D 7S 6D 5S
`;
const endgame = (extra = ''): SolitaireGame => ({ ...gameFromBoard(board(ENDGAME + extra)), everActed: true, hintsUsed: 1 });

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
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: HEIGHT, toJSON() {} } as DOMRect);
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface Harness {
  game: () => SolitaireGame;
  dispatched: SolitaireGameAction[];
  container: HTMLElement;
  calls: string[];
  restarts: unknown[];
}

function pastRecord(result: Partial<SolitaireResult>, finishedAt: number): GameResultRecord {
  const r: SolitaireResult = {
    won: true, outcome: 'won', cardsOnFoundations: 52, seed: 9, dealAlgorithm: 1, drawMode: 1, scoring: 'standard', timed: false,
    pass: 1, recycles: 0, moves: 100, moveScore: 500, hintsUsed: 0, undosUsed: 0, redosUsed: 0, ...result,
  };
  return { id: `r${finishedAt}`, sessionId: `s${finishedAt}`, profileId: 'p', gameId: 'solitaire', gameVersion: '0.1.0', mode: 'draw-1', seed: 9, result: r, activeMs: 60_000, finishedAt };
}

function mount(start: SolitaireGame, settings: Record<string, unknown> = {}, past?: readonly GameResultRecord[]): Harness {
  const store = new InMemorySettings();
  for (const [k, v] of Object.entries(settings)) void store.set(`game.solitaire.${k}`, v);
  const services = createGameServices({ gameId: 'solitaire', settings: store, rng: createRng(1) });
  const dispatched: SolitaireGameAction[] = [];
  const calls: string[] = [];
  const restarts: unknown[] = [];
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
          activeMs={() => 125_400}
          onNewGame={() => calls.push('new')}
          onRestart={(request) => {
            calls.push('restart');
            restarts.push(request);
          }}
          onExit={() => calls.push('exit')}
          pastResults={past ? async () => past : undefined}
        />
      </div>
    );
  }
  const { container } = render(<Host />);
  return { game: () => current, dispatched, container, calls, restarts };
}

const pile = (h: Harness, id: string) => h.container.querySelector<HTMLElement>(`[data-pile="${id}"]`)!;
const said = (h: Harness) => h.container.querySelector('[data-announce]')!.textContent!.replace(/\u200b/g, '');
/** 4.3: from the stock, down to T0, then right along the columns. */
function focusPile(h: Harness, id: string) {
  act(() => pile(h, 'stock').focus());
  act(() => void fireEvent.keyDown(pile(h, 'stock'), { key: 'ArrowDown' }));
  for (let i = 0; i < Number(id.slice(1)); i++) act(() => void fireEvent.keyDown(pile(h, `T${i}`), { key: 'ArrowRight' }));
}
const button = (h: Harness, name: string) => within(h.container).queryByRole('button', { name });
const onFoundations = (h: Harness) => ['F0', 'F1', 'F2', 'F3'].map((f) => h.container.querySelector(`[data-pile="${f}"] [data-card]`)?.getAttribute('data-card') ?? '');
/** Advance the playback `n` steps (each step's timer is set after the previous render). */
function steps(n: number) {
  for (let i = 0; i < n; i++) act(() => void vi.advanceTimersByTime(AUTO_FINISH_STEP_MS));
}
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('auto-finish (5.4)', () => {
  it('is offered as Finish (instead of Hint) only when the win is certain', () => {
    const h = mount(endgame());
    expect(button(h, 'Finish')).not.toBeNull();
    expect(button(h, 'Hint')).toBeNull();
    cleanup();
    const notYet = mount({ ...gameFromBoard(board(`${ENDGAME.replace('F3: AS 2S 3S', 'F3: AS 2S')}\nstock: 3s`)) });
    expect(button(notYet, 'Finish')).toBeNull();
    expect(button(notYet, 'Hint')).not.toBeNull();
  });

  it('wins at once and plays the cards back one every 80 ms; the moves are each one action', () => {
    const h = mount(endgame());
    act(() => button(h, 'Finish')!.click());
    // Every move was dispatched before anything moved: the game is won already.
    expect(h.dispatched.filter((a) => 'type' in a && a.type === 'move')).toHaveLength(40);
    expect(isWon(h.game().board)).toBe(true);
    expect(h.game().history).toHaveLength(40);
    // The board shows the first card going up, then one more per step.
    expect(h.container.querySelector('[data-bar="finish"]')?.textContent).toContain('Finishing…');
    const first = onFoundations(h);
    act(() => void vi.advanceTimersByTime(AUTO_FINISH_STEP_MS));
    expect(onFoundations(h)).not.toEqual(first);
    steps(45);
    expect(h.container.querySelector('[data-bar="finish"]')).toBeNull();
    expect(onFoundations(h)).toEqual(['KC', 'KD', 'KH', 'KS']);
    expect(animations.some((a) => a.keyframes.some((k) => String(k.transform ?? '').startsWith('translate(')))).toBe(true);
  });

  it('skipping lands on the same final state and score as watching', () => {
    const watched = mount(endgame());
    act(() => button(watched, 'Finish')!.click());
    steps(60);
    const final = watched.game();
    cleanup();
    const skipped = mount(endgame());
    act(() => button(skipped, 'Finish')!.click());
    act(() => button(skipped, 'Skip')!.click());
    expect(skipped.container.querySelector('[data-bar="finish"]')).toBeNull();
    expect(onFoundations(skipped)).toEqual(['KC', 'KD', 'KH', 'KS']);
    expect(skipped.game()).toEqual(final);
    expect(skipped.game().score).toBe(400);
  });

  it('follows the auto-finish preference (#26): "ask" offers, "off" hides, "always" finishes by itself', () => {
    const ask = mount(endgame(), { autoFinish: 'ask' });
    expect(button(ask, 'Finish')).not.toBeNull();
    expect(isWon(ask.game().board)).toBe(false);
    cleanup();
    const off = mount(endgame(), { autoFinish: 'off' });
    expect(button(off, 'Finish')).toBeNull();
    expect(isWon(off.game().board)).toBe(false);
    cleanup();
    const always = mount(endgame(), { autoFinish: 'always' });
    expect(isWon(always.game().board)).toBe(true);
    expect(button(always, 'Finish')).toBeNull();
  });

  it('the move that makes it possible says so', () => {
    const before = ENDGAME.replace(' 5D 4S\n', ' 5D\n').replace(' 4C 3H\n', ' 4C\n  T4: 4s 3H\n');
    const h = mount({ ...gameFromBoard(board(before)), everActed: true });
    expect(button(h, 'Finish')).toBeNull();
    focusPile(h, 'T4');
    act(() => void fireEvent.keyDown(pile(h, 'T4'), { key: 'f' }));
    expect(h.game().board.tableau[4].map((c) => c.faceUp)).toEqual([true]);
    expect(said(h)).toBe('Three of hearts to the hearts foundation. Turned up Four of spades. Score 15. You can finish automatically.');
    expect(button(h, 'Finish')).not.toBeNull();
  });
});

describe('the win', () => {
  it('is announced assertively, celebrated, and the celebration can be skipped', async () => {
    const h = mount(endgame(), {}, [pastRecord({ moveScore: 500 }, 1)]);
    act(() => button(h, 'Finish')!.click());
    act(() => button(h, 'Skip')!.click());
    const win = h.container.querySelector('[aria-live="assertive"]')!;
    expect(win.textContent).toBe('You won! Score 400. 40 moves in 2:05.');
    expect(h.container.querySelector('[data-celebration]')).not.toBeNull();
    expect(h.container.querySelector('[data-results]')).toBeNull();
    act(() => button(h, 'Skip')!.click());
    await flush();
    expect(h.container.querySelector('[data-celebration]')).toBeNull();
    expect(within(h.container).getByRole('dialog', { name: 'You won' })).toBeTruthy();
  });

  it('the celebration ends by itself', async () => {
    const h = mount(endgame());
    act(() => button(h, 'Finish')!.click());
    act(() => button(h, 'Skip')!.click());
    expect(h.container.querySelector('[data-celebration]')).not.toBeNull();
    act(() => void vi.advanceTimersByTime(CELEBRATION_MS));
    expect(h.container.querySelector('[data-results]')).not.toBeNull();
  });

  it('with reduced motion there is no celebration and nothing bounces: the still results at once', () => {
    osReduce = true;
    const h = mount(endgame());
    act(() => button(h, 'Finish')!.click());
    steps(60);
    expect(h.container.querySelector('[data-celebration]')).toBeNull();
    expect(h.container.querySelector('[data-results]')).not.toBeNull();
    expect(animations.every((a) => a.keyframes.every((k) => !('transform' in k)))).toBe(true);
  });

  it('a game opened already won shows the results', () => {
    const h = mount(endgame(), {});
    act(() => button(h, 'Finish')!.click());
    const won = h.game();
    cleanup();
    const again = mount(won);
    expect(again.container.querySelector('[data-results]')).not.toBeNull();
    expect(again.container.querySelector('[data-celebration]')).toBeNull();
  });
});

describe('the results screen', () => {
  async function results(past?: readonly GameResultRecord[], settings: Record<string, unknown> = {}) {
    osReduce = true;
    const h = mount(endgame(), settings, past);
    act(() => button(h, 'Finish')!.click());
    act(() => button(h, 'Skip')!.click());
    await flush();
    return { h, dialog: within(h.container).getByRole('dialog', { name: 'You won' }) };
  }
  const rows = (el: HTMLElement) => Object.fromEntries([...el.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));

  it('shows the outcome, score, time, moves, hints and undos, best and streak, readable in order', async () => {
    const { dialog } = await results([pastRecord({ moveScore: 500 }, 1), pastRecord({ moveScore: 300, won: false, outcome: 'lost' }, 2), pastRecord({ moveScore: 350 }, 3)]);
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(within(dialog).getByRole('heading', { name: 'You won' }));
    expect(dialog?.textContent).toContain('Deal 0 · Draw 1 · Standard');
    expect(dialog.querySelector('[data-result="score"]')?.textContent).toContain('400');
    // #27: 40 moves beat the earlier wins' 100; 2:05 is slower than their 1:00.
    expect(rows(dialog)).toMatchObject({ Time: '2:05', Moves: '40 · fewest moves (was 100)', 'Hints used': '1', 'Undos used': '0', 'Personal best': '500', 'Win streak': '2 games' });
  });

  it('flags a faster win (#27)', async () => {
    const slow = { ...pastRecord({}, 1), activeMs: 200_000 };
    const { dialog } = await results([slow]);
    expect(rows(dialog).Time).toBe('2:05 · fastest win (was 3:20)');
  });

  it('counts best and streak only since a statistics reset, and lists the achievements this game earned (#27)', async () => {
    const past = [pastRecord({ moveScore: 500 }, 1), pastRecord({ moveScore: 300, won: false, outcome: 'lost' }, 2), pastRecord({ moveScore: 350, moves: 30 }, 3)];
    const { dialog } = await results(past, { 'stats.resetAt': 2 });
    expect(rows(dialog)).toMatchObject({ 'Personal best': 'New best (was 350)', 'Win streak': '2 games', Moves: '40' }); // the 500 before the reset is not counted
    // Every achievement this game could earn was earned by an earlier result (before the reset too).
    expect(within(dialog).queryByRole('region', { name: 'Achievements earned' })).toBeNull();
  });

  it('a first win lists its achievements', async () => {
    const { dialog } = await results([]);
    const earned = within(dialog).getByRole('region', { name: 'Achievements earned' });
    expect(within(earned).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['First win', 'No going back', 'Quick hands']);
  });

  it('flags a new personal best', async () => {
    const { dialog } = await results([pastRecord({ moveScore: 150 }, 1)]);
    expect(rows(dialog)['Personal best']).toBe('New best (was 150)');
    expect(rows(dialog)['Win streak']).toBe('2 games');
  });

  it('breaks a timed score down into move points, penalty and bonus', async () => {
    osReduce = true;
    const h = mount({ ...gameFromBoard({ ...board(ENDGAME), timed: true }), everActed: true });
    act(() => button(h, 'Finish')!.click());
    act(() => button(h, 'Skip')!.click());
    await flush();
    const breakdown = within(h.container).getByRole('dialog').querySelector('dl[aria-label="Score breakdown"]') as HTMLElement;
    expect(rows(breakdown)).toEqual({ 'Moves and cards': '400', 'Time penalty': '\u221224', 'Time bonus': '+5600' });
    expect(h.container.querySelector('[data-result="score"]')?.textContent).toContain('5976');
  });

  it('without earlier results from the host, shows no best or streak', async () => {
    const { dialog } = await results(undefined);
    expect(rows(dialog)['Personal best']).toBeUndefined();
    expect(rows(dialog)['Win streak']).toBeUndefined();
  });

  it('New game, Restart this deal (same seed and modes) and Back to library', async () => {
    const { h, dialog } = await results([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'New game' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restart this deal' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to library' }));
    expect(h.calls).toEqual(['new', 'restart', 'exit']);
    expect(h.restarts).toEqual([{ seed: 0, options: { seed: 0, drawMode: 1, scoring: 'standard', timed: false } }]);
  });

  it('a manual winning move shows the results too', async () => {
    osReduce = true;
    const g = gameFromBoard(board(`
      F0: AC 2C 3C 4C 5C 6C 7C 8C 9C 10C JC QC KC
      F1: AD 2D 3D 4D 5D 6D 7D 8D 9D 10D JD QD KD
      F2: AH 2H 3H 4H 5H 6H 7H 8H 9H 10H JH QH KH
      F3: AS 2S 3S 4S 5S 6S 7S 8S 9S 10S JS QS
      T0: KS
    `));
    const h = mount({ ...g, everActed: true });
    focusPile(h, 'T0');
    act(() => void fireEvent.keyDown(pile(h, 'T0'), { key: 'f' }));
    expect(isWon(h.game().board)).toBe(true);
    await flush();
    expect(h.container.querySelector('[data-results]')).not.toBeNull();
  });
});
