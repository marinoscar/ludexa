/**
 * #189: every game in the library has a tile picture, drawn from the game's
 * own bundled SVG (a data URI: no request, so it shows offline), with the
 * game's alt text. The details page shows the same tile.
 */
import 'fake-indexeddb/auto';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { listGames } from '@ludexa/game-registry';
import { freshStore, renderConsumer } from './consumerHarness';

describe('game tiles', () => {
  it('gives every game card a tile from its bundled picture', async () => {
    await freshStore();
    renderConsumer('/');
    for (const game of listGames()) {
      const card = await screen.findByRole('article', { name: game.manifest.name });
      const tile = within(card).getByRole('img', { name: game.manifest.tile.alt });
      expect(tile).toHaveAttribute('data-game-tile', game.manifest.id);
      expect(tile.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    }
  });

  it('shows the tile on the game details page', async () => {
    await freshStore();
    const solitaire = listGames().find((g) => g.manifest.id === 'solitaire')!;
    renderConsumer('/games/solitaire');
    const tile = await screen.findByRole('img', { name: solitaire.manifest.tile.alt });
    expect(tile).toHaveAttribute('data-game-tile', 'solitaire');
  });
});
