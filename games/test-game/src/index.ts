import type { GameModule } from '@ludexa/game-sdk';
import type { TallyAction, TallyOptions, TallyResult, TallyState } from './engine';
import { tallyEngine } from './engine';
import { tallyManifest } from './manifest';

export * from './engine';
export { tallyManifest, tallyTheme } from './manifest';

export const tallyModule: GameModule<TallyState, TallyAction, TallyOptions, TallyResult> = {
  manifest: tallyManifest,
  engine: tallyEngine,
  defaultOptions: () => ({}),
  loadView: () => import('./view'),
};

export default tallyModule;
