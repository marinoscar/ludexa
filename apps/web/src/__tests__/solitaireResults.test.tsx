// Solitaire's end of game in the shell (#24), on the real play route over fake-indexeddb:
// Finish wins at once and records the result once (also when the app is closed during
// the celebration); the results screen reads the personal best and streak from local
// storage; Restart this deal deals the same seed; a played game ended by New game is
// recorded once as not won, with a brief, neutral line.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { gameFromBoard, serializeGame, solitaireManifest } from '@ludexa/game-solitaire';
import type { DexieLocalStore } from '@ludexa/local-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { board } from '../../../../games/solitaire/test/helpers/board';
import { wrapState } from '../services/envelope';
import { freshStore, renderConsumer } from './consumerHarness';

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
const SEED = 4242;
const original = HTMLElement.prototype.getBoundingClientRect;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute('data-solitaire')) return original.call(this);
    return { x: 0, y: 0, top: 0, left: 0, right: 360, bottom: 583, width: 360, height: 583, toJSON: () => ({}) } as DOMRect;
  });
});

afterEach(() => vi.restoreAllMocks());

/** A saved game one Finish away from the win, as the play page would have saved it. */
async function seedEndgame(store: DexieLocalStore, profileId: string): Promise<string> {
  const game = { ...gameFromBoard({ ...board(ENDGAME), seed: SEED }), everActed: true };
  const session = await store.createSession({
    profileId,
    gameId: 'solitaire',
    saveSchemaVersion: solitaireManifest.saveSchemaVersion,
    mode: 'draw-1',
    seed: SEED,
    state: wrapState(serializeGame(game), { gameVersion: solitaireManifest.version, activeMs: 95_000, startedAt: 0 }) as never,
  });
  return session.id;
}

async function finish(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Finish' }));
}

describe('Solitaire: the win in the shell', () => {
  it('Finish wins at once, records the result once, and the results screen shows the best and streak', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    // An earlier win of the same draw and scoring mode: the best to compare with.
    await store.recordResult({
      profileId: profile.id,
      gameId: 'solitaire',
      sessionId: 'earlier',
      mode: 'draw-1',
      seed: 1,
      outcome: 'won',
      activeTimeMs: 300_000,
      data: { gameVersion: '0.1.0', result: { won: true, outcome: 'won', cardsOnFoundations: 52, seed: 1, dealAlgorithm: 1, drawMode: 1, scoring: 'standard', timed: false, pass: 1, recycles: 0, moves: 140, moveScore: 650, hintsUsed: 0, undosUsed: 0, redosUsed: 0 } },
    });
    const sessionId = await seedEndgame(store, profile.id);
    const user = userEvent.setup();
    renderConsumer('/play/solitaire');
    await finish(user);
    // The result is recorded before the playback ends (the controller records at the win).
    await waitFor(async () => expect((await store.listResults(profile.id, { gameId: 'solitaire' })).map((r) => r.sessionId)).toContain(sessionId));
    await user.click(screen.getByRole('button', { name: 'Skip' })); // the playback
    await user.click(await screen.findByRole('button', { name: 'Skip' })); // the celebration
    const dialog = await screen.findByRole('dialog', { name: 'You won' });
    expect(within(dialog).getByText('400')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByText('Personal best').nextElementSibling).toHaveTextContent('650'));
    expect(within(dialog).getByText('Win streak').nextElementSibling).toHaveTextContent('2 games');
    expect(within(dialog).getByText('Moves').nextElementSibling).toHaveTextContent('40');
    // The shell shows no "Game over" bar of its own for a game with its own results.
    expect(screen.queryByRole('region', { name: 'Game over' })).toBeNull();
    const results = await store.listResults(profile.id, { gameId: 'solitaire' });
    expect(results.filter((r) => r.sessionId === sessionId)).toHaveLength(1);
    expect(results.find((r) => r.sessionId === sessionId)).toMatchObject({ outcome: 'won', moves: 40 });
  });

  it('closing the app during the celebration records the result once and opens a new deal', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const sessionId = await seedEndgame(store, profile.id);
    const user = userEvent.setup();
    const first = renderConsumer('/play/solitaire');
    await finish(user);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('You won!')).toBeInTheDocument();
    await waitFor(async () => expect(await store.listResults(profile.id)).toHaveLength(1));
    first.unmount(); // the app is closed in the middle of the celebration
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions).toHaveLength(1));
    expect(screen.queryByRole('dialog', { name: 'You won' })).toBeNull();
    const results = await store.listResults(profile.id);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ sessionId, outcome: 'won' });
    expect((await store.listActiveSessions(profile.id)).sessions[0]!.id).not.toBe(sessionId);
  });

  it('Restart this deal deals the same seed again', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const sessionId = await seedEndgame(store, profile.id);
    const user = userEvent.setup();
    renderConsumer('/play/solitaire');
    await finish(user);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'You won' })).getByRole('button', { name: 'Restart this deal' }));
    await waitFor(async () => {
      const { sessions } = await store.listActiveSessions(profile.id);
      expect(sessions.map((s) => [s.seed, s.id === sessionId])).toEqual([[SEED, false]]);
    });
    expect(await screen.findByRole('group', { name: 'Stock, 24 cards' })).toBeInTheDocument();
    expect(await store.listResults(profile.id)).toHaveLength(1);
  });
});

describe('Solitaire: a game ended without a win', () => {
  it('asks first, records it once as not won, and says so briefly', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const user = userEvent.setup();
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    // Draw once (a played game, S2): the stock is a button-like pile; D draws from the table.
    const stock = await screen.findByRole('group', { name: 'Stock, 24 cards' });
    stock.focus();
    await user.keyboard('d');
    await screen.findByRole('group', { name: 'Stock, 23 cards' });
    const before = (await store.listActiveSessions(profile.id)).sessions[0]!.id;

    await user.click(screen.getByRole('button', { name: 'New game' }));
    const confirm = await screen.findByRole('dialog', { name: 'Start a new game? This game will count as a loss.' });
    await user.click(within(confirm).getByRole('button', { name: 'Keep playing' }));
    expect(await store.listResults(profile.id)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'New game' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'New game' }));
    expect(await screen.findByText(/^Last game ended without a win: Draw 1 · 1 move · \d:\d\d\.$/, {}, { timeout: 4000 })).toBeInTheDocument();
    const results = await store.listResults(profile.id);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ sessionId: before, outcome: 'lost', moves: 1 });
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions.map((s) => s.id)).not.toContain(before));
  });

  it('an untouched deal ends without a question and without a result', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const user = userEvent.setup();
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'New game' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(async () => expect((await store.listSessions(profile.id, { status: 'abandoned' })).sessions).toHaveLength(1));
    expect(await store.listResults(profile.id)).toHaveLength(0);
    expect(screen.queryByText(/Last game ended/)).toBeNull();
  });
});
