import type { GameAvailability } from '@ludexa/game-sdk';
import type { ScummvmPackManifest } from '@ludexa/game-packs';

/**
 * The library card's line (#171). The adventures come from the server's ScummVM pack
 * (Administration → Game packs), downloaded to the device by itself. The card says
 * "Ready offline" only when a checked pack is on the device and this page can run
 * the engine; otherwise it says plainly what is missing. With a pack, the card shows
 * the pack's title (the owner's name for it, for example "Freeware adventures").
 */
export const NO_PACK = 'Your server has no adventures yet';
export const NO_WASM = 'The adventures are on this device, but this browser page cannot run them yet: your server needs an update';

export async function scummvmAvailability(readPack: () => Promise<ScummvmPackManifest | null>, wasm: () => Promise<boolean>): Promise<GameAvailability> {
  let pack: ScummvmPackManifest | null = null;
  try {
    pack = await readPack();
  } catch {
    pack = null;
  }
  if (!pack || pack.games.length === 0) return { label: NO_PACK, ready: false };
  const title = pack.title.trim().slice(0, 80);
  if (!(await wasm().catch(() => false))) return { label: NO_WASM, ready: false, title };
  const count = pack.games.length === 1 ? pack.games[0]!.title : `${pack.games.length} adventures`;
  return { label: `${count} · Ready offline on this device`, ready: true, title };
}
