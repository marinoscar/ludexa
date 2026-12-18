/**
 * Retro Adventure (epic #75): the PrinceJS cinematic platformer hosted as a
 * Ludexa game. This entry is in the library's first chunk, so it imports
 * nothing heavy: the view (and with it Phaser, the legacy runtime and the
 * bundled practice pack) loads only when the game opens. The runtime layer is
 * imported from its own paths (src/runtime/*) by tests and the view.
 */
import type { GameModule } from '@ludexa/game-sdk';
import { campaignEngine, type CampaignAction, type CampaignOptions, type CampaignResult, type CampaignState } from './campaign/engine';
import { campaignOptions } from './campaign/mode-settings';
import { campaignNewGameQuestion, campaignResumeLine } from './campaign/resume-line';
import { adventureAvailability } from './content/availability';
import { adventureManifest } from './manifest';

export * from './campaign/engine';
export { adventureManifest, adventureTheme } from './manifest';
export { adventureAvailability } from './content/availability';

export const adventureModule: GameModule<CampaignState, CampaignAction, CampaignOptions, CampaignResult> = {
  manifest: adventureManifest,
  engine: campaignEngine,
  // The mode's rules come from the profile's settings when the campaign starts (#90).
  defaultOptions: (mode, settings) => campaignOptions(mode, settings),
  // Where Continue really starts: the start of the saved level (#91).
  resumeLine: campaignResumeLine,
  // A campaign in progress is never ended without the player's yes (#93).
  newGameQuestion: campaignNewGameQuestion,
  // Read lazily: the storage module stays out of the library's first chunk (#96).
  availability: () => adventureAvailability(async () => (await import('./content/personal')).hasPersonalPack()),
  loadView: () => import('./view/GameView'),
  loadSettingsView: () => import('./view/SettingsView'),
};

export default adventureModule;
