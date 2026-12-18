import type { GameManifest, GameTheme } from '@ludexa/game-sdk';
import { tile } from './tile';
import { ADVENTURE_MODES, GAME_ID, SAVE_SCHEMA_VERSION } from './campaign/engine';

/**
 * A neutral, original theme: night stone and torchlight. The working title is
 * neutral until branding is cleared (docs/decisions/retro-adventure-content.md).
 */
export const adventureTheme: GameTheme = {
  id: GAME_ID,
  mode: 'dark',
  colors: {
    ground: '#14121F',
    surface: '#1E1B2E',
    raised: '#2B2742',
    divider: '#3A3557',
    text: '#F5F1E6',
    muted: '#C9C1DD',
    primary: '#F2B544',
    onPrimary: '#1A1206',
    accent: '#F2B544',
  },
};

export const adventureManifest: GameManifest = {
  id: GAME_ID,
  name: 'Retro Adventure',
  version: '0.1.0',
  saveSchemaVersion: SAVE_SCHEMA_VERSION,
  category: 'adventure',
  modes: ADVENTURE_MODES,
  offline: true,
  theme: adventureTheme,
  description: 'A cinematic platformer of traps, gates and sword fights. Practice levels included; the campaign plays once your server has its game files.',
  tile,
  minPlayers: 1,
};
