import type { GameManifest, GameTheme } from '@ludexa/game-sdk';
import { GAME_ID, SAVE_SCHEMA_VERSION } from './engine';
import { tile } from './tile';

/** A dark, hot theme: ember on charcoal. */
export const doomTheme: GameTheme = {
  id: GAME_ID,
  mode: 'dark',
  colors: {
    ground: '#140C0A',
    surface: '#22140F',
    raised: '#331E16',
    divider: '#4E2E21',
    text: '#FBEDE6',
    muted: '#D9B9AA',
    primary: '#FF7A3D',
    onPrimary: '#1A0802',
    accent: '#F2C14E',
  },
};

/**
 * The game's own name is neutral; the card and the play screen show the title of the
 * game files the owner added (for example "Freedoom").
 */
export const doomManifest: GameManifest = {
  id: GAME_ID,
  name: 'Classic Shooter',
  version: '0.1.0',
  saveSchemaVersion: SAVE_SCHEMA_VERSION,
  category: 'classic',
  modes: [{ id: 'play', label: 'Play' }],
  offline: true,
  theme: doomTheme,
  description: 'The classic first-person shooter engine, playing the game files your server provides (such as Freedoom), offline. Each game keeps its own save slots.',
  tile,
  minPlayers: 1,
};
