import type { GameAvailability } from '@ludexa/game-sdk';

/**
 * The library card's line (#82). The practice levels are bundled and always
 * play; the campaign needs the player's own game files (#96). The card never
 * says "ready" without them. `hasPersonalPack` reads this device only.
 */
export async function adventureAvailability(hasPersonalPack: () => Promise<boolean>): Promise<GameAvailability> {
  let imported = false;
  try {
    imported = await hasPersonalPack();
  } catch {
    imported = false;
  }
  return imported ? { label: 'Your game files are on this device', ready: true } : { label: 'Practice levels included · Import your game files', ready: false };
}

/** Until the import flow (#96) lands there is nowhere a personal pack can be. */
export const noPersonalPack = async (): Promise<boolean> => false;
