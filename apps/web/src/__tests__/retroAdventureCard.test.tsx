/**
 * #82: Retro Adventure appears in the library like Solitaire, says honestly
 * that the campaign needs the player's files, and opens through the same Play
 * and Details links.
 */
import 'fake-indexeddb/auto';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { freshStore, renderConsumer } from './consumerHarness';

describe('Retro Adventure in the library', () => {
  it('shows its card with the availability line and the usual links', async () => {
    await freshStore();
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Retro Adventure' });
    const line = await within(card).findByText('Practice levels included · Import your game files');
    expect(line).toHaveAttribute('data-availability', 'needs-files');
    expect(within(card).queryByText(/offline ready/i)).toBeNull();
    expect(within(card).getByRole('link', { name: 'Play Retro Adventure' })).toHaveAttribute('href', expect.stringContaining('retro-adventure'));
    expect(within(card).getByRole('link', { name: 'About Retro Adventure' })).toHaveAttribute('href', '/games/retro-adventure');
  });

  it('gives the other games no availability line', async () => {
    await freshStore();
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Solitaire' });
    expect(card.querySelector('[data-availability]')).toBeNull();
  });
});
