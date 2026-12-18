import type { GameAvailability } from '@ludexa/game-sdk';

/**
 * The library card's line (#82, #96, #166). The practice levels are bundled and
 * always play; the campaign needs game files, which the server's administrator
 * adds (Administration → Game packs) and which download to the device by
 * themselves (docs/game-packs.md). The card says "Ready offline" only once a
 * complete, validated pack is on this device. There is no import on the device:
 * nothing to offer. `hasPersonalPack` reads this device only.
 */
export const NOT_IMPORTED = 'Practice levels included · Game files not on this device yet';
export const READY_OFFLINE = 'Ready offline · your game files are on this device';

/**
 * `imported` answers true, false, or the stored pack's title (#145): the card
 * then names the owner's files, for example "Prince of Persia · Ready offline".
 * The title is the owner's text, on this device only; the game's name stays neutral.
 */
export async function adventureAvailability(imported: () => Promise<boolean | string | null>): Promise<GameAvailability> {
  let answer: boolean | string | null = false;
  try {
    answer = await imported();
  } catch {
    answer = false;
  }
  if (typeof answer === 'string' && answer.trim() !== '') {
    const title = answer.trim().slice(0, 80);
    return { label: `${title} · Ready offline on this device`, ready: true, title };
  }
  return answer === true ? { label: READY_OFFLINE, ready: true } : { label: NOT_IMPORTED, ready: false };
}
