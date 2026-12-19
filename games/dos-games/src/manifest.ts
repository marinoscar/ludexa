import type { GameManifest, GameTheme } from '@ludexa/game-sdk';
import { GAME_ID, SAVE_SCHEMA_VERSION } from './engine';
import { tile } from './tile';

/** A dark phosphor theme: green on a deep screen. */
export const dosTheme: GameTheme = {
  id: GAME_ID,
  mode: 'dark',
  colors: {
    ground: '#0B1712',
    surface: '#12231B',
    raised: '#1B3328',
    divider: '#2A4A3B',
    text: '#EAF7EF',
    muted: '#B5D3C1',
    primary: '#5CF08F',
    onPrimary: '#05140C',
    accent: '#F2D36B',
  },
};

export const dosManifest: GameManifest = {
  id: GAME_ID,
  name: 'DOS Games',
  version: '0.1.0',
  saveSchemaVersion: SAVE_SCHEMA_VERSION,
  category: 'classic',
  modes: [{ id: 'play', label: 'Play' }],
  offline: true,
  theme: dosTheme,
  description: 'Classic DOS programs your server provides, played offline in DOSBox. Each game keeps its own saves.',
  tile,
  minPlayers: 1,
};
