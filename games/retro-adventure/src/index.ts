/**
 * Retro Adventure (epic #75): the PrinceJS cinematic platformer hosted as a
 * Ludexa game. This entry is in the library's first chunk, so it imports
 * nothing heavy: the view (and with it Phaser, the legacy runtime and the
 * bundled practice pack) loads only when the game opens. The runtime layer is
 * imported from its own paths (src/runtime/*) by tests and the view.
 */
import type { GameModule } from '@ludexa/game-sdk';
import { campaignEngine, type CampaignAction, type CampaignOptions, type CampaignResult, type CampaignState, isAdventureMode } from './campaign/engine';
import { adventureAvailability, noPersonalPack } from './content/availability';
import { adventureManifest } from './manifest';

export * from './campaign/engine';
export { adventureManifest, adventureTheme } from './manifest';
export { adventureAvailability } from './content/availability';

export const adventureModule: GameModule<CampaignState, CampaignAction, CampaignOptions, CampaignResult> = {
  manifest: adventureManifest,
  engine: campaignEngine,
  defaultOptions: (mode) => ({ mode: isAdventureMode(mode) ? mode : 'classic' }),
  availability: () => adventureAvailability(noPersonalPack),
  loadView: () => import('./view/GameView'),
  loadSettingsView: () => import('./view/SettingsView'),
};

export default adventureModule;
