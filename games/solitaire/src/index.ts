import type { GameModule } from '@ludexa/game-sdk';
import { solitaireEngine } from './engine';
import type { SolitaireGame, SolitaireGameAction } from './engine/game';
import type { SolitaireOptions, SolitaireResult } from './engine/types';
import { optionsForMode, solitaireManifest } from './manifest';

export * from './engine';
export { solitaireManifest, solitaireFelt, SOLITAIRE_MODES, optionsForMode } from './manifest';
export type { SolitaireModeId } from './manifest';
export * from './hints';
export { formatScore, formatTime } from './format';

/**
 * The game as the registry sees it. The view (#22, `src/view/`) loads lazily; it is in
 * the bundle, the APK and the precache like everything else, never fetched.
 */
export const solitaireModule: GameModule<SolitaireGame, SolitaireGameAction, SolitaireOptions, SolitaireResult> = {
  manifest: solitaireManifest,
  engine: solitaireEngine,
  defaultOptions: (mode) => optionsForMode(mode === 'draw-3' ? 'draw-3' : 'draw-1'),
  loadView: () => import('./view'),
};

export default solitaireModule;
