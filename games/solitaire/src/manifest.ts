import type { GameManifest, GameTheme } from '@ludexa/game-sdk';
import { tile } from './tile';
import { SAVE_SCHEMA_VERSION } from './engine/game';
import type { SolitaireOptions } from './engine/types';

/**
 * "Solitaire: Felt" (docs/brand/README.md) on the SDK's theme roles. Ground is Felt
 * (the table), surface Deep felt (the bars), raised and divider Card back, text Text,
 * muted Muted, the primary action and the accent Token (the Hint button and ring),
 * with Suit black on it.
 */
export const solitaireFelt: GameTheme = {
  id: 'solitaire',
  mode: 'dark',
  colors: {
    ground: '#0F5B4A',
    surface: '#0B4638',
    raised: '#12715C',
    divider: '#12715C',
    text: '#F4FBF8',
    muted: '#BFE9DB',
    primary: '#FFC53D',
    onPrimary: '#10201B',
    accent: '#FFC53D',
  },
};

/** The modes the library offers. Scoring and Timed are options of a new game (R14), not modes. */
export const SOLITAIRE_MODES = [
  { id: 'draw-1', label: 'Draw 1' },
  { id: 'draw-3', label: 'Draw 3' },
] as const;

export type SolitaireModeId = (typeof SOLITAIRE_MODES)[number]['id'];

/** The engine options of a mode (draw mode), with the scoring choices a new game adds. */
export function optionsForMode(
  mode: SolitaireModeId,
  extra: Pick<SolitaireOptions, 'scoring' | 'timed'> = {},
): SolitaireOptions {
  return { drawMode: mode === 'draw-3' ? 3 : 1, scoring: extra.scoring ?? 'standard', timed: extra.timed ?? false };
}

export const solitaireManifest: GameManifest = {
  id: 'solitaire',
  name: 'Solitaire',
  version: '0.3.0',
  saveSchemaVersion: SAVE_SCHEMA_VERSION,
  category: 'cards',
  modes: SOLITAIRE_MODES,
  offline: true,
  theme: solitaireFelt,
  description: 'Klondike: build the four foundations from Ace to King. Draw 1 or draw 3.',
  tile,
  minPlayers: 1,
};
