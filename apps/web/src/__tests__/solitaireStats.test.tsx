// Solitaire statistics, streaks, bests and achievements in the shell (#27), over
// fake-indexeddb: the statistics page (filters by profile and mode, readable figures,
// achievements with their dates), a reset that asks first and deletes nothing, numbers
// that do not change when the same results are imported twice, the library card's line,
// and achievements stored once when a game is won.
import 'fake-indexeddb/auto';

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { gameFromBoard, serializeGame, solitaireManifest, type SolitaireResult } from '@ludexa/game-solitaire';
import { exportAll, importData, type DexieLocalStore } from '@ludexa/local-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { board } from '../../../../games/solitaire/test/helpers/board';
import { wrapState } from '../services/envelope';
import { freshStore, renderConsumer } from './consumerHarness';

const base: SolitaireResult = {
  won: true,
  outcome: 'won',
  cardsOnFoundations: 52,
  seed: 7,
  dealAlgorithm: 1,
  drawMode: 1,
  scoring: 'standard',
  timed: false,
  pass: 1,
  recycles: 0,
  moves: 100,
  moveScore: 500,
  hintsUsed: 1,
  undosUsed: 1,
  redosUsed: 0,
};
const lost = { won: false, outcome: 'lost', cardsOnFoundations: 9 } as const;

/** A recorded result, stored as the play page stores it. */
async function result(store: DexieLocalStore, profileId: string, sessionId: string, day: number, seconds: number, over: Partial<SolitaireResult> = {}) {
  const r = { ...base, ...over };
  await store.recordResult({
    profileId,
    gameId: 'solitaire',
    sessionId,
    mode: r.drawMode === 3 ? 'draw-3' : 'draw-1',
    seed: r.seed,
    outcome: r.outcome,
    moves: r.moves,
    activeTimeMs: seconds * 1000,
    data: { gameVersion: '0.3.0', result: r },
    finishedAt: new Date(Date.UTC(2026, 0, day, 12)).toISOString(),
  });
}

/** Player 1: Draw 1 Standard W L W W, Draw 3 Vegas W L (the package's fixture). */
async function seedPlayer1(store: DexieLocalStore, profileId: string) {
  await result(store, profileId, 's1', 1, 125, { moves: 120, moveScore: 600, hintsUsed: 2, undosUsed: 3 });
  await result(store, profileId, 's2', 2, 200, { ...lost, moves: 40, moveScore: 50 });
  await result(store, profileId, 's3', 3, 400, { moves: 100, moveScore: 650, hintsUsed: 0, undosUsed: 1 });
  await result(store, profileId, 's4', 4, 290, { moves: 110, moveScore: 580, hintsUsed: 0, undosUsed: 0 });
  await result(store, profileId, 's5', 5, 600, { drawMode: 3, scoring: 'vegas', moves: 150, moveScore: 208, hintsUsed: 1, undosUsed: 2 });
  await result(store, profileId, 's6', 6, 100, { ...lost, drawMode: 3, scoring: 'vegas', moves: 30, moveScore: -7 });
}

const figure = (id: string) => {
  const el = document.querySelector(`[data-figure="${id}"] dd`);
  return el?.textContent ?? null;
};

afterEach(() => vi.restoreAllMocks());

describe('the statistics page', () => {
  it('shows the combined numbers, filters by mode and by profile, and lists achievements with dates', async () => {
    const store = await freshStore();
    const p1 = await store.ensureDefaultProfile();
    const p2 = await store.createProfile({ name: 'Player B' });
    await seedPlayer1(store, p1.id);
    await result(store, p2.id, 'b1', 3, 50, { drawMode: 3, hintsUsed: 0, undosUsed: 0 });
    const user = userEvent.setup();
    renderConsumer('/stats/solitaire');

    expect(await screen.findByRole('heading', { level: 1, name: 'Solitaire statistics' })).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'All modes' });
    expect(figure('played')).toBe('6');
    expect(figure('won')).toBe('4');
    expect(figure('lost')).toBe('2');
    expect(figure('win-rate')).toBe('67%');
    expect(figure('current-streak')).toBe('0');
    expect(figure('best-streak')).toBe('3');
    expect(figure('fastest-win')).toBe('2:05');
    expect(figure('fewest-moves')).toBe('100');
    expect(figure('average-time')).toBe('4:45');
    expect(figure('total-time')).toBe('28:35');
    expect(figure('best-score')).toBeNull(); // scores of different modes do not compare

    // Mode filter: a native select, by keyboard as well as by pointer.
    await user.selectOptions(screen.getByLabelText('Mode'), 'Draw 1 · Standard (4)');
    await screen.findByRole('heading', { name: 'Draw 1 · Standard' });
    expect(figure('best-score')).toBe('650');
    expect(figure('win-rate')).toBe('75%');
    expect(figure('current-streak')).toBe('2');

    // Achievements: earned ones carry the date of the result that earned them.
    const list = screen.getByRole('list', { name: 'Achievements' });
    const first = within(list).getByRole('heading', { name: 'First win' }).closest('li')!;
    expect(first).toHaveAttribute('data-earned', 'true');
    expect(first).toHaveTextContent(`Earned ${new Date(Date.UTC(2026, 0, 1, 12)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`);
    const five = within(list).getByRole('heading', { name: 'On a roll' }).closest('li')!;
    expect(five).toHaveAttribute('data-earned', 'false');
    expect(within(five).getByRole('progressbar', { name: 'On a roll progress' })).toHaveAttribute('aria-valuetext', '3 of 5');
    expect(screen.getByText('6 of 8 earned by Player 1')).toBeInTheDocument();
    // Each earned achievement is stored once, with that date.
    await waitFor(async () => expect(await store.listAchievements(p1.id, 'solitaire')).toHaveLength(6));
    const firstWin = (await store.listAchievements(p1.id, 'solitaire')).find((a) => a.achievementId === 'first-win');
    expect(firstWin?.unlockedAt).toBe(new Date(Date.UTC(2026, 0, 1, 12)).toISOString());

    // Profile filter: another profile's numbers, without switching the active profile.
    await user.selectOptions(screen.getByLabelText('Profile'), 'Player B');
    await waitFor(() => expect(figure('played')).toBe('0')); // Draw 1 · Standard is still selected
    await user.selectOptions(screen.getByLabelText('Mode'), 'All modes (1)');
    await waitFor(() => expect(figure('won')).toBe('1'));
    expect(screen.getByText('5 of 8 earned by Player B')).toBeInTheDocument();
    expect(await store.listAchievements(p1.id, 'solitaire')).toHaveLength(6);
  });

  it('reset asks first, then clears only the statistics of that profile', async () => {
    const store = await freshStore();
    const p1 = await store.ensureDefaultProfile();
    const p2 = await store.createProfile({ name: 'Player B' });
    await seedPlayer1(store, p1.id);
    await result(store, p2.id, 'b1', 3, 50);
    const saved = await store.createSession({ profileId: p1.id, gameId: 'solitaire', saveSchemaVersion: 3, mode: 'draw-1', seed: 9, state: { kept: true } });
    const user = userEvent.setup();
    renderConsumer('/stats/solitaire');
    await screen.findByRole('heading', { name: 'All modes' });
    await waitFor(async () => expect(await store.listAchievements(p1.id, 'solitaire')).toHaveLength(6));

    await user.click(screen.getByRole('button', { name: 'Reset statistics' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset Solitaire statistics for Player 1?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(figure('played')).toBe('6');

    await user.click(screen.getByRole('button', { name: 'Reset statistics' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset' }));
    expect(await screen.findByText('Statistics reset for Player 1.')).toBeInTheDocument();
    await waitFor(() => expect(figure('played')).toBe('0'));
    expect(screen.getByText('No games finished since the statistics were reset.')).toBeInTheDocument();
    // Nothing was deleted: results, the save, the achievements and the other profile stay.
    expect(await store.listResults(p1.id, { gameId: 'solitaire' })).toHaveLength(6);
    expect((await store.getSession(p1.id, saved.id))?.status).toBe('active');
    expect(await store.listAchievements(p1.id, 'solitaire')).toHaveLength(6);
    expect(screen.getByText('6 of 8 earned by Player 1')).toBeInTheDocument();
    expect(await store.listResults(p2.id)).toHaveLength(1);
    expect(await store.getSetting({ kind: 'game', profileId: p2.id, gameId: 'solitaire' }, 'stats.resetAt')).toBeUndefined();
    await user.selectOptions(screen.getByLabelText('Profile'), 'Player B');
    await waitFor(() => expect(figure('played')).toBe('1'));
  });

  it('a reset that cannot be written says so, changes nothing, and works when tried again', async () => {
    const store = await freshStore();
    const p1 = await store.ensureDefaultProfile();
    await seedPlayer1(store, p1.id);
    const setSetting = store.setSetting.bind(store);
    let failNext = true;
    vi.spyOn(store, 'setSetting').mockImplementation((scope, key, value, options) => {
      if (key === 'stats.resetAt' && failNext) {
        failNext = false;
        return Promise.reject(new Error('quota'));
      }
      return setSetting(scope, key, value, options);
    });
    const user = userEvent.setup();
    renderConsumer('/stats/solitaire');
    await screen.findByRole('heading', { name: 'All modes' });
    await user.click(screen.getByRole('button', { name: 'Reset statistics' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset' }));
    expect(await screen.findByText("The statistics couldn't be reset. Nothing was changed.")).toBeInTheDocument();
    expect(figure('played')).toBe('6');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Reset statistics' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(figure('played')).toBe('0'));
  });

  it('importing the same results twice changes no number', async () => {
    const source = await freshStore();
    const p1 = await source.ensureDefaultProfile();
    await seedPlayer1(source, p1.id);
    const file = JSON.stringify(await exportAll(source));
    const store = await freshStore();
    await importData(store, file, { mode: 'merge' });
    await importData(store, file, { mode: 'merge' });
    const user = userEvent.setup();
    renderConsumer(`/stats/solitaire?profile=${p1.id}`);
    await screen.findByRole('heading', { name: 'All modes' });
    expect([figure('played'), figure('won'), figure('best-streak'), figure('total-time')]).toEqual(['6', '4', '3', '28:35']);
    await user.selectOptions(screen.getByLabelText('Mode'), 'Draw 3 · Vegas (2)');
    await waitFor(() => expect(figure('best-score')).toBe('+208 points'));
  });

  it('is reachable from the game page and from Stats', async () => {
    await freshStore();
    const user = userEvent.setup();
    renderConsumer('/games/solitaire');
    await user.click(await screen.findByRole('link', { name: 'Solitaire statistics' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Solitaire statistics' })).toBeInTheDocument();
    renderConsumer('/stats');
    expect((await screen.findAllByRole('link', { name: 'Solitaire statistics' })).length).toBeGreaterThan(0);
  });
});

describe('the library card', () => {
  it('shows the best score and the current streak of the next game\u2019s mode', async () => {
    const store = await freshStore();
    const p1 = await store.ensureDefaultProfile();
    await seedPlayer1(store, p1.id);
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Solitaire' });
    expect(await within(card).findByText('Draw 1 · Standard: best 650 · streak 2')).toBeInTheDocument();
  });

  it('shows nothing before the first game', async () => {
    await freshStore();
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Solitaire' });
    expect(card.querySelector('[data-results-summary]')).toBeNull();
  });
});

describe('achievements when a game is won', () => {
  const original = HTMLElement.prototype.getBoundingClientRect;
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-solitaire')) return original.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: 360, bottom: 583, width: 360, height: 583, toJSON: () => ({}) } as DOMRect;
    });
  });

  it('are listed on the results screen and stored once', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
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
    const game = { ...gameFromBoard({ ...board(ENDGAME), seed: 4242 }), everActed: true };
    await store.createSession({
      profileId: profile.id,
      gameId: 'solitaire',
      saveSchemaVersion: solitaireManifest.saveSchemaVersion,
      mode: 'draw-1',
      seed: 4242,
      state: wrapState(serializeGame(game), { gameVersion: solitaireManifest.version, activeMs: 95_000, startedAt: 0 }) as never,
    });
    const user = userEvent.setup();
    renderConsumer('/play/solitaire');
    await user.click(await screen.findByRole('button', { name: 'Finish' }));
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    const dialog = await screen.findByRole('dialog', { name: 'You won' });
    const earned = await within(dialog).findByRole('region', { name: 'Achievements earned' });
    expect(within(earned).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['First win', 'No going back', 'On your own', 'Quick hands']);
    await waitFor(async () => expect((await store.listAchievements(profile.id, 'solitaire')).map((a) => a.achievementId).sort()).toEqual(['first-win', 'no-hint-win', 'no-undo-win', 'quick-win']));
  });
});
