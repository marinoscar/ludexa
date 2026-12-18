import type { GameAvailability } from '@ludexa/game-sdk';

/**
 * The library card's line (#82, #96). The practice levels are bundled and
 * always play; the campaign needs the player's own game files. The card says
 * "Ready offline" only once a complete, validated import is on this device;
 * otherwise it offers the import. `hasPersonalPack` reads this device only.
 */
export const NOT_IMPORTED = 'Practice levels included · Game files not imported';
export const READY_OFFLINE = 'Ready offline · your game files are on this device';

export async function adventureAvailability(hasPersonalPack: () => Promise<boolean>): Promise<GameAvailability> {
  let imported = false;
  try {
    imported = await hasPersonalPack();
  } catch {
    imported = false;
  }
  return imported ? { label: READY_OFFLINE, ready: true } : { label: NOT_IMPORTED, ready: false, action: { label: 'Import your game files' } };
}
