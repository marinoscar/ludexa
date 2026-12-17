// Solitaire settings in the shell (#26): the sheet on the game's page and in the game,
// stored per profile in local storage, read by the next game (draw mode, scoring), kept
// across a relaunch, and never applied to the game in progress unless the player
// starts a new one.
import 'fake-indexeddb/auto';

import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACTIVE_PROFILE_SETTING } from '../services/profiles';
import { freshStore, renderConsumer } from './consumerHarness';

const original = HTMLElement.prototype.getBoundingClientRect;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute('data-solitaire')) return original.call(this);
    return { x: 0, y: 0, top: 0, left: 0, right: 360, bottom: 583, width: 360, height: 583, toJSON: () => ({}) } as DOMRect;
  });
});

afterEach(() => vi.restoreAllMocks());

const header = () => document.querySelector('header')?.textContent ?? '';
const stat = (name: string) => document.querySelector(`[data-stat="${name}"]`)?.textContent ?? null;

async function gameSettings(store: Awaited<ReturnType<typeof freshStore>>, profileId: string) {
  const list = await store.listSettings({ kind: 'game', profileId, gameId: 'solitaire' });
  return Object.fromEntries(list.map((s) => [s.key, s.value]));
}

describe('Solitaire settings', () => {
  it('opens from the game page, and the next game follows the saved draw mode and scoring', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const user = userEvent.setup();
    const first = renderConsumer('/games/solitaire');
    await user.click(await screen.findByRole('button', { name: 'Solitaire settings' }));
    const sheet = await screen.findByRole('dialog', { name: 'Solitaire settings' });
    expect(within(sheet).getByLabelText<HTMLInputElement>('Draw 1').checked).toBe(true);
    expect(within(sheet).getByLabelText<HTMLInputElement>('Standard').checked).toBe(true);
    await user.click(within(sheet).getByLabelText('Draw 3'));
    await user.click(within(sheet).getByLabelText('Vegas'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(async () => expect(await gameSettings(store, profile.id)).toMatchObject({ drawMode: 'draw-3', scoring: 'vegas' }));
    first.unmount();

    // A relaunch (a new render over the same database): the library's Play opens Draw 3, Vegas.
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    expect(header()).toContain('Draw 3');
    expect(stat('score')).toBe('Score−52 points');
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions.map((s) => s.mode)).toEqual(['draw-3']));
  });

  it('keeps each profile’s settings apart', async () => {
    const store = await freshStore();
    const a = await store.ensureDefaultProfile();
    await store.setSetting({ kind: 'game', profileId: a.id, gameId: 'solitaire' }, 'scoring', 'none');
    const b = await store.createProfile({ name: 'Player B' });
    await store.setSetting({ kind: 'global' }, ACTIVE_PROFILE_SETTING, b.id);
    const view = renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    // Player B has no settings: the defaults (Draw 1, Standard scoring).
    expect(header()).toContain('Draw 1');
    expect(stat('score')).toBe('Score0');
    view.unmount();

    await store.setSetting({ kind: 'global' }, ACTIVE_PROFILE_SETTING, a.id);
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    expect(stat('score')).toBeNull();
    expect(await gameSettings(store, b.id)).toEqual({});
  });

  it('changing the draw mode mid-game leaves the game alone; Play Draw 3 now opens Draw 3 and keeps the Draw 1 game saved', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const user = userEvent.setup();
    const { router } = renderConsumer('/play/solitaire?mode=draw-1');
    const table = await screen.findByRole('group', { name: 'Solitaire table' });
    act(() => within(table).getByRole('group', { name: 'Stock, 24 cards' }).focus());
    await user.keyboard('d');
    await screen.findByRole('group', { name: 'Stock, 23 cards' });
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const sheet = screen.getByRole('dialog', { name: 'Solitaire settings' });
    await user.click(within(sheet).getByLabelText('Draw 3'));
    expect(within(sheet).getByRole('status')).toHaveTextContent('applies to your next game');
    // The game is unchanged: still Draw 1, one card on the waste, one move.
    expect(screen.getByRole('group', { name: 'Stock, 23 cards' })).toBeInTheDocument();
    expect(stat('moves')).toBe('Moves1');
    await waitFor(async () => {
      const [session] = (await store.listActiveSessions(profile.id)).sessions;
      expect(session).toMatchObject({ mode: 'draw-1', revision: 2 });
    });

    await user.click(within(sheet).getByRole('button', { name: 'Play Draw 3 now' }));
    await waitFor(() => expect(router.state.location.search).toBe('?mode=draw-3'));
    await screen.findByRole('group', { name: 'Stock, 24 cards' });
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions.map((s) => s.mode).sort()).toEqual(['draw-1', 'draw-3']));
  });

  it('a scoring change applies when the player starts a new game from the sheet', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const user = userEvent.setup();
    renderConsumer('/play/solitaire?mode=draw-1');
    await screen.findByRole('group', { name: 'Solitaire table' });
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const sheet = screen.getByRole('dialog', { name: 'Solitaire settings' });
    await user.click(within(sheet).getByLabelText('Vegas'));
    expect(stat('score')).toBe('Score0');
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions).toHaveLength(1));
    const [before] = (await store.listActiveSessions(profile.id)).sessions;
    await act(async () => {
      await user.click(within(sheet).getByRole('button', { name: 'Start a new game now' }));
    });
    await waitFor(() => expect(stat('score')).toBe('Score−52 points'));
    await waitFor(async () => {
      const sessions = (await store.listActiveSessions(profile.id)).sessions;
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.id).not.toBe(before!.id);
    });
  });
});
