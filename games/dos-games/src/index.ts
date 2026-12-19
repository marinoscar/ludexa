/**
 * DOS Games (#172, epic #168): the DOS programs on the server's DOS games pack,
 * played offline in DOSBox (js-dos). This entry is in the library's first chunk, so
 * it imports nothing heavy: the view, the engine and the pack store load only when
 * the game or its card needs them.
 */
import type { GameModule } from '@ludexa/game-sdk';
import { dosEngine, type DosAction, type DosOptions, type DosResult, type DosState } from './engine';
import { dosAvailability } from './content/availability';
import { dosManifest } from './manifest';

export * from './engine';
export { dosManifest, dosTheme } from './manifest';
export { dosAvailability } from './content/availability';

export const dosModule: GameModule<DosState, DosAction, DosOptions, DosResult> = {
  manifest: dosManifest,
  engine: dosEngine,
  defaultOptions: () => ({}),
  resumeLine: ({ state }) => {
    const game = (state as Partial<DosState> | null)?.game;
    return game && typeof game.title === 'string' ? `Continue ${game.title}` : null;
  },
  availability: () =>
    dosAvailability(
      async () => (await (await import('./content/store')).sharedDosPackStore().read())?.manifest ?? null,
      async () => (await import('./runtime/wasm')).canRunWasm(),
    ),
  packs: { typeId: 'dos-games', load: async () => (await import('./content/server-pack')).serverPackInstaller() },
  loadView: () => import('./view/GameView'),
};

export default dosModule;
