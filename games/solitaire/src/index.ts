import type { GameModule } from '@ludexa/game-sdk';
import { abandonResult, solitaireEngine } from './engine';
import type { SolitaireGame, SolitaireGameAction } from './engine/game';
import type { SolitaireOptions, SolitaireResult } from './engine/types';
import { solitaireManifest } from './manifest';
import { isSolitaireMode, summarizeSave } from './persistence';
import { solitaireResultsSummary, solitaireStatistics } from './statistics';
import { preferredMode, preferredOptions } from './settings';

export * from './engine';
export { solitaireManifest, solitaireFelt, SOLITAIRE_MODES, optionsForMode } from './manifest';
export type { SolitaireModeId } from './manifest';
export * from './hints';
export { formatScore, formatTime } from './format';
export { readResultRecord, bucketOf, byEnd, currentStreak, bestScore, scoreBreakdown, recapResult } from './results';
export {
  SOLITAIRE_BUCKETS,
  bucketLabel,
  uniqueEntries,
  readEntries,
  winRatePercent,
  solitaireStats,
  statFigures,
  solitaireStatistics,
  solitaireResultsSummary,
} from './statistics';
export type { StatsFilter, SolitaireStats } from './statistics';
export { SOLITAIRE_ACHIEVEMENTS, QUICK_WIN_MS, solitaireAchievements, achievementsEarnedBy } from './achievements';
export type { SolitaireAchievementStatus } from './achievements';
export type { SolitaireResultEntry, ResultRecordInput, SolitaireBucket, ScoreLine, SolitaireRecap } from './results';
export {
  SAVE_SET_ASIDE_MESSAGE,
  readSave,
  summarizeGame,
  summarizeSave,
  modeOfGame,
  isSolitaireMode,
  newGameOptions,
} from './persistence';
export type { ReadSaveOutcome, SolitaireSaveSummary, NewGamePreferences } from './persistence';
export {
  PREFERENCE_KEYS,
  DEFAULT_PREFERENCES,
  SCORING_CHOICES,
  AUTO_FINISH_CHOICES,
  readPreferences,
  preferredMode,
  preferredOptions,
  nextGame,
  pendingChanges,
  finishPolicy,
} from './settings';
export type { AutoFinish, NextGame, Preferences } from './settings';

/**
 * The game as the registry sees it. The view (#22, `src/view/`) loads lazily; it is in
 * the bundle, the APK and the precache like everything else, never fetched.
 */
export const solitaireModule: GameModule<SolitaireGame, SolitaireGameAction, SolitaireOptions, SolitaireResult> = {
  manifest: solitaireManifest,
  engine: solitaireEngine,
  // #26: a new game follows the player's saved draw mode, scoring and Timed.
  defaultMode: preferredMode,
  defaultOptions: (mode, settings) => preferredOptions(isSolitaireMode(mode) ? mode : 'draw-1', settings),
  summarizeSave,
  // #24: a played game ended without a win is recorded once as lost; the view shows the results.
  abandonResult,
  showsResults: true,
  loadView: () => import('./view'),
  loadSettingsView: () => import('./view').then((m) => ({ default: m.SolitaireSettingsView })),
  // #27: statistics, achievements and the library card's line, from the recorded results.
  statistics: solitaireStatistics,
  resultsSummary: solitaireResultsSummary,
};

export default solitaireModule;
