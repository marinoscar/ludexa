import type { GameAvailability } from '@ludexa/game-sdk';
import type { DosPackManifest } from '@ludexa/game-packs';

/**
 * The library card's line (#172). The games come from the server's DOS games pack
 * (Administration → Game packs), downloaded to the device by itself. The card says
 * "Ready offline" only when a checked pack is on the device and this page can run
 * DOSBox; otherwise it says plainly what is missing.
 */
export const NO_PACK = 'Your server has no DOS games yet';
export const NO_WASM = 'DOS games are on this device, but this browser page cannot run them yet: your server needs an update';

export async function dosAvailability(readPack: () => Promise<DosPackManifest | null>, wasm: () => Promise<boolean>): Promise<GameAvailability> {
  let pack: DosPackManifest | null = null;
  try {
    pack = await readPack();
  } catch {
    pack = null;
  }
  if (!pack || pack.games.length === 0) return { label: NO_PACK, ready: false };
  if (!(await wasm().catch(() => false))) return { label: NO_WASM, ready: false };
  const count = pack.games.length === 1 ? pack.games[0]!.title : `${pack.games.length} games`;
  return { label: `${count} · Ready offline on this device`, ready: true };
}
