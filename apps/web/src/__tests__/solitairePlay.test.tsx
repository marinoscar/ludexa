// Solitaire in the shell (#22): the library offers it, the play route draws the
// table, and a resize, rotation or fold changes only the layout, never the game.
import { screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { freshStore, renderConsumer } from './consumerHarness';

const size = { width: 360, height: 583 };
const original = HTMLElement.prototype.getBoundingClientRect;

beforeEach(() => {
  size.width = 360;
  size.height = 583;
  // jsdom lays nothing out: the view measures its root, so give that a size.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute('data-solitaire')) return original.call(this);
    return { x: 0, y: 0, top: 0, left: 0, right: size.width, bottom: size.height, width: size.width, height: size.height, toJSON: () => ({}) } as DOMRect;
  });
});

afterEach(() => vi.restoreAllMocks());

/** Every card on the table, pile by pile, in order. */
const tableCards = (): string =>
  [...document.querySelectorAll('[data-pile]')]
    .map((pile) => `${pile.getAttribute('data-pile')}:${[...pile.querySelectorAll('[data-card]')].map((c) => c.getAttribute('data-card')).join(',')}`)
    .join(' ');

describe('Solitaire in the library', () => {
  it('has a card that plays it', async () => {
    await freshStore();
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Solitaire' });
    expect(within(card).getByRole('link', { name: 'Play Solitaire' })).toHaveAttribute('href', '/play/solitaire');
  });
});

describe('the Solitaire table', () => {
  it('deals and draws the table with its piles, score, time and moves, and saves the deal', async () => {
    const store = await freshStore();
    renderConsumer('/play/solitaire');
    const table = await screen.findByRole('group', { name: 'Solitaire table' });
    expect(within(table).getByRole('group', { name: 'Stock, 24 cards' })).toBeInTheDocument();
    expect(within(table).getByRole('group', { name: /^Column 7: 6 face-down cards, face up / })).toBeInTheDocument();
    expect(within(table).getAllByRole('group', { name: /^Foundation \d, empty$/ })).toHaveLength(4);
    expect(document.querySelectorAll('[data-card]')).toHaveLength(29);
    expect(screen.getByText('Moves')).toBeInTheDocument();
    expect(screen.getByText('0:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    const profile = await store.ensureDefaultProfile();
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions.map((s) => s.gameId)).toContain('solitaire'));
  });

  it('keeps the game when the screen rotates, folds or resizes', async () => {
    const store = await freshStore();
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    const profile = await store.ensureDefaultProfile();
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions).toHaveLength(1));
    const before = tableCards();
    const revision = (await store.listActiveSessions(profile.id)).sessions[0]!.revision;
    expect(document.querySelector('[data-board]')).toHaveAttribute('data-arrangement', 'top');

    for (const [width, height, arrangement] of [[844, 333, 'side'], [673, 784, 'top'], [1440, 843, 'top'], [360, 583, 'top']] as const) {
      size.width = width;
      size.height = height;
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      await waitFor(() => expect(document.querySelector('[data-board]')).toHaveAttribute('data-arrangement', arrangement));
      expect(tableCards()).toBe(before);
    }
    expect(document.querySelector('[data-solitaire]')).toHaveAttribute('data-chrome', 'stacked');
    expect((await store.listActiveSessions(profile.id)).sessions[0]!.revision).toBe(revision);
  });

  it('shows a hint without playing it, and closes it', async () => {
    await freshStore();
    const user = userEvent.setup();
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    const before = tableCards();
    await user.click(screen.getByRole('button', { name: 'Hint' }));
    expect(screen.getByRole('status')).toHaveTextContent(/^Hint: /);
    expect(document.querySelector('[data-ring="target"]')).not.toBeNull();
    expect(tableCards()).toBe(before);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(document.querySelector('[data-ring]')).toBeNull();
  });

  it('keeps the table colour and card back chosen in the menu for this profile', async () => {
    const store = await freshStore();
    const user = userEvent.setup();
    renderConsumer('/play/solitaire');
    await screen.findByRole('group', { name: 'Solitaire table' });
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const menu = screen.getByRole('dialog', { name: 'Solitaire settings' });
    await user.click(within(menu).getByLabelText('Wine red'));
    await user.click(within(menu).getByLabelText('Navy'));
    await user.click(within(menu).getByLabelText('Left-handed layout'));
    expect(document.querySelector('[data-solitaire]')).toHaveStyle({ background: '#5C1E33' });
    const profile = await store.ensureDefaultProfile();
    await waitFor(async () => {
      const settings = await store.listSettings({ kind: 'game', profileId: profile.id, gameId: 'solitaire' });
      expect(Object.fromEntries(settings.map((s) => [s.key, s.value]))).toMatchObject({ tableColor: 'wine', cardBack: 'navy', leftHanded: true });
    });
  });
});
