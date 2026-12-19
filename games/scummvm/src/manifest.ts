import type { GameManifest, GameTheme } from '@ludexa/game-sdk';
import { GAME_ID, SAVE_SCHEMA_VERSION } from './engine';
import { tile } from './tile';

/** A night theme: moonlight on deep blue. */
export const scummvmTheme: GameTheme = {
  id: GAME_ID,
  mode: 'dark',
  colors: {
    ground: '#0E1428',
    surface: '#18213D',
    raised: '#243056',
    divider: '#34437A',
    text: '#EEF1FB',
    muted: '#B9C2E0',
    primary: '#F2C14E',
    onPrimary: '#1A1404',
    accent: '#8FB3FF',
  },
};

/**
 * The game's own name is neutral; the card and the play screen show the title of the
 * adventures the owner added (for example "Freeware adventures").
 */
export const scummvmManifest: GameManifest = {
  id: GAME_ID,
  name: 'Classic Adventures',
  version: '0.1.0',
  saveSchemaVersion: SAVE_SCHEMA_VERSION,
  category: 'classic',
  modes: [{ id: 'play', label: 'Play' }],
  offline: true,
  theme: scummvmTheme,
  description: 'Point-and-click adventures in ScummVM, playing the games your server provides (such as the freeware Lure of the Temptress), offline. Each adventure keeps its own saves.',
  tile,
  minPlayers: 1,
};
