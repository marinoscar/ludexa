/**
 * Classic Adventures (#171, epic #168): the point-and-click adventures on the server's
 * ScummVM pack (the freeware Lure of the Temptress, Beneath a Steel Sky, Flight of the
 * Amazon Queen and Drascula, or the owner's own copies), played offline in ScummVM.
 * This entry is in the library's first chunk, so it imports nothing heavy: the view,
 * the player connection and the pack store load only when the game or its card needs them.
 */
import type { GameModule } from '@ludexa/game-sdk';
import { scummvmEngine, type ScummvmAction, type ScummvmOptions, type ScummvmResult, type ScummvmState } from './engine';
import { scummvmAvailability } from './content/availability';
import { scummvmManifest } from './manifest';

export * from './engine';
export { scummvmManifest, scummvmTheme } from './manifest';
export { scummvmAvailability } from './content/availability';

export const scummvmModule: GameModule<ScummvmState, ScummvmAction, ScummvmOptions, ScummvmResult> = {
  manifest: scummvmManifest,
  engine: scummvmEngine,
  defaultOptions: () => ({}),
  resumeLine: ({ state }) => {
    const game = (state as Partial<ScummvmState> | null)?.game;
    return game && typeof game.title === 'string' ? `Continue ${game.title}` : null;
  },
  availability: () =>
    scummvmAvailability(
      async () => (await (await import('./content/store')).sharedScummvmPackStore().read())?.manifest ?? null,
      async () => (await import('./runtime/wasm')).canRunWasm(),
    ),
  packs: { typeId: 'scummvm', load: async () => (await import('./content/server-pack')).serverPackInstaller() },
  loadView: () => import('./view/GameView'),
};

export default scummvmModule;
