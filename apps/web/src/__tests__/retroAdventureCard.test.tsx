/**
 * #82: Retro Adventure appears in the library like Solitaire, says honestly
 * that the campaign needs the player's files, and opens through the same Play
 * and Details links.
 */
import 'fake-indexeddb/auto';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { freshStore, renderConsumer } from './consumerHarness';

describe('Retro Adventure in the library', () => {
  it('shows its card with the availability line and the usual links', async () => {
    await freshStore();
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Retro Adventure' });
    const line = await within(card).findByText('Practice levels included · Game files not imported');
    expect(line).toHaveAttribute('data-availability', 'needs-files');
    expect(within(card).queryByText(/offline ready/i)).toBeNull();
    expect(within(card).getByRole('link', { name: 'Play Retro Adventure' })).toHaveAttribute('href', expect.stringContaining('retro-adventure'));
    expect(within(card).getByRole('link', { name: 'About Retro Adventure' })).toHaveAttribute('href', '/games/retro-adventure');
    // #96: the card offers the import, which opens the game's settings sheet on its page.
    expect(within(card).getByRole('link', { name: 'Import your game files' })).toHaveAttribute('href', '/games/retro-adventure?settings=open');
  });

  it('gives the other games no availability line', async () => {
    await freshStore();
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Solitaire' });
    expect(card.querySelector('[data-availability]')).toBeNull();
  });
});

describe('Retro Adventure while the server pack downloads (#164)', () => {
  it('says "Getting ready" and still offers Play, then reads its line again', async () => {
    const { setPackPending, notePackChanged, resetPackState } = await import('../packs/state');
    await freshStore();
    renderConsumer('/');
    const card = await screen.findByRole('article', { name: 'Retro Adventure' });
    await within(card).findByText('Practice levels included · Game files not imported');
    act(() => setPackPending('retro-adventure', true));
    const line = await within(card).findByText('Getting ready · downloading the game files');
    expect(line).toHaveAttribute('data-availability', 'getting-ready');
    expect(within(card).getByRole('link', { name: 'Play Retro Adventure' })).toBeInTheDocument();
    act(() => {
      setPackPending('retro-adventure', false);
      notePackChanged();
    });
    await within(card).findByText('Practice levels included · Game files not imported');
    resetPackState();
  });
});
