/**
 * Statistics and achievements as a game gives them to the host (issue #27). The game
 * computes them, pure, from its immutable result records (`GameResultRecord`), so they
 * can be rebuilt after an import or a backup sync; the host only shows them and stores
 * each achievement unlock once. No storage, no clock, no network.
 */
import type { GameSettings } from './services';

/**
 * The game setting (per profile, `game.<gameId>.stats.resetAt`) that resets a game's
 * statistics: epoch milliseconds; results that ended at or before it are not counted.
 * Results, saves and achievement unlocks are never deleted by a reset.
 */
export const STATS_RESET_KEY = 'stats.resetAt';

/** The reset time stored in a game's settings, or null (never reset). */
export function statsResetAt(settings: Pick<GameSettings, 'get'>): number | null {
  const value = settings.get<unknown>(STATS_RESET_KEY, null);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The results that count after a reset: those that ended after `resetAt` (all when null). */
export function sinceReset<T extends { readonly finishedAt: number }>(results: readonly T[], resetAt: number | null): T[] {
  return resetAt === null ? [...results] : results.filter((r) => r.finishedAt > resetAt);
}

/** One number of a statistics group, as shown: `{ id: 'won', label: 'Won', value: '12' }`. */
export interface StatFigure {
  readonly id: string;
  readonly label: string;
  /** The value as text ("67%", "3:05", "—" when there is none yet). */
  readonly value: string;
}

/** A filter of the statistics (the first is the combined one): "All modes", "Draw 3 · Vegas". */
export interface StatGroup {
  readonly id: string;
  readonly label: string;
  /** Results counted in this group. */
  readonly played: number;
  readonly figures: readonly StatFigure[];
}

/** One achievement with its progress, derived from the results. */
export interface AchievementStatus {
  /** Stable id (never reused), unique within the game. */
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** `current` of `target` (capped at `target`). */
  readonly current: number;
  readonly target: number;
  /** Epoch ms of the result that earned it, or null while not earned. */
  readonly earnedAt: number | null;
}

/** What `GameModule.statistics` returns. */
export interface GameStatistics {
  /** The combined group first, then one per mode. */
  readonly groups: readonly StatGroup[];
  readonly achievements: readonly AchievementStatus[];
}
