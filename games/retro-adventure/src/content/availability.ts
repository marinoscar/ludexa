import type { GameAvailability } from '@ludexa/game-sdk';

/**
 * The library card's line (#82, #96). The practice levels are bundled and
 * always play; the campaign needs the player's own game files. The card says
 * "Ready offline" only once a complete, validated import is on this device;
 * otherwise it offers the import. `hasPersonalPack` reads this device only.
 */
export const NOT_IMPORTED = 'Practice levels included · Game files not imported';
export const READY_OFFLINE = 'Ready offline · your game files are on this device';

/**
 * `imported` answers true, false, or the imported pack's title (#145): the card
 * then names the owner's own files, for example "Prince of Persia · Ready offline".
 * The title is the owner's text, on this device only; the game's name stays neutral.
 */
export async function adventureAvailability(imported: () => Promise<boolean | string | null>): Promise<GameAvailability> {
  let answer: boolean | string | null = false;
  try {
    answer = await imported();
  } catch {
    answer = false;
  }
  if (typeof answer === 'string' && answer.trim() !== '') return { label: `${answer.trim().slice(0, 80)} · Ready offline on this device`, ready: true };
  return answer === true ? { label: READY_OFFLINE, ready: true } : { label: NOT_IMPORTED, ready: false, action: { label: 'Import your game files' } };
}
