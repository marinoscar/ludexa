import type { GameManifest, GameTheme } from '@ludexa/game-sdk';
import { tile } from './tile';
import { SAVE_SCHEMA_VERSION } from './engine';

/** A dark slate theme: deliberately unlike the shell, to prove a game owns its colors. */
export const tallyTheme: GameTheme = {
  id: 'test-game',
  mode: 'dark',
  colors: {
    ground: '#1B1F3A',
    surface: '#252A4A',
    raised: '#323863',
    divider: '#3F4675',
    text: '#F2F3FA',
    muted: '#B4B9DA',
    primary: '#8FD3FF',
    onPrimary: '#0B1530',
    accent: '#FFB86B',
  },
};

export const tallyManifest: GameManifest = {
  id: 'test-game',
  name: 'Tally',
  version: '0.1.0',
  saveSchemaVersion: SAVE_SCHEMA_VERSION,
  category: 'numbers',
  modes: [{ id: 'classic', label: 'Classic' }],
  offline: true,
  theme: tallyTheme,
  description: 'Reach the target exactly by taking or skipping dealt numbers.',
  tile,
  minPlayers: 1,
};
