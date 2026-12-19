/**
 * Classic Shooter (#170, epic #168): the DOOM-engine games on the server's pack
 * (Freedoom, or the owner's own game files), played offline in Chocolate Doom. This
 * entry is in the library's first chunk, so it imports nothing heavy: the view, the
 * player connection and the pack store load only when the game or its card needs them.
 */
import type { GameModule } from '@ludexa/game-sdk';
import { doomEngine, type DoomAction, type DoomOptions, type DoomResult, type DoomState } from './engine';
import { doomAvailability } from './content/availability';
import { doomManifest } from './manifest';

export * from './engine';
export { doomManifest, doomTheme } from './manifest';
export { doomAvailability } from './content/availability';

export const doomModule: GameModule<DoomState, DoomAction, DoomOptions, DoomResult> = {
  manifest: doomManifest,
  engine: doomEngine,
  defaultOptions: () => ({}),
  resumeLine: ({ state }) => {
    const game = (state as Partial<DoomState> | null)?.game;
    return game && typeof game.title === 'string' ? `Continue ${game.title}` : null;
  },
  availability: () =>
    doomAvailability(
      async () => (await (await import('./content/store')).sharedDoomPackStore().read())?.manifest ?? null,
      async () => (await import('./runtime/wasm')).canRunWasm(),
    ),
  packs: { typeId: 'doom', load: async () => (await import('./content/server-pack')).serverPackInstaller() },
  loadView: () => import('./view/GameView'),
};

export default doomModule;
