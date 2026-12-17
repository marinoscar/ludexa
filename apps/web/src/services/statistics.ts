import type { AnyGameModule } from '@ludexa/game-registry';
import { createGameSettings, STATS_RESET_KEY, statsResetAt, type AchievementStatus, type GameResultRecord, type GameStatistics } from '@ludexa/game-sdk';
import type { AchievementUnlock, LocalStore } from '@ludexa/local-storage';

import { toResultRecord } from './saveStore';
import { loadSettingsPort } from './settingsPort';

/**
 * A game's statistics for one profile (#27), read from local storage only: every result
 * of the game (immutable records, so the numbers are rebuilt the same after a relaunch, an
 * import or a backup sync), the reset time (a game setting of that profile) and the
 * achievement unlocks stored for it.
 */
export interface LoadedStatistics {
  readonly statistics: GameStatistics;
  /** Each achievement with its earned date: the earlier of the derived date and a stored unlock. */
  readonly achievements: readonly AchievementStatus[];
  readonly resetAt: number | null;
  /** The game's results, as the SDK reads them. */
  readonly results: readonly GameResultRecord[];
}

const epoch = (iso: string): number => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NaN;
};

/** Derived achievements merged with stored unlocks: a stored unlock (another device, an import) counts as earned at its date. */
export function mergeUnlocks(derived: readonly AchievementStatus[], unlocks: readonly AchievementUnlock[]): AchievementStatus[] {
  const stored = new Map<string, number>();
  for (const u of unlocks) {
    const at = epoch(u.unlockedAt);
    if (!Number.isFinite(at)) continue;
    stored.set(u.achievementId, Math.min(stored.get(u.achievementId) ?? at, at));
  }
  return derived.map((a) => {
    const at = stored.get(a.id);
    if (at === undefined) return a;
    const earnedAt = a.earnedAt === null ? at : Math.min(a.earnedAt, at);
    return { ...a, earnedAt, current: a.target };
  });
}

/** Read a game's results, reset time and unlocks for `profileId` and compute its statistics. Null when the game has none. */
export async function loadStatistics(store: LocalStore, profileId: string, game: AnyGameModule): Promise<LoadedStatistics | null> {
  if (!game.statistics) return null;
  const gameId = game.manifest.id;
  const [stored, port, unlocks] = await Promise.all([
    store.listResults(profileId, { gameId }),
    loadSettingsPort(store, profileId, gameId),
    store.listAchievements(profileId, gameId),
  ]);
  const results = stored.map(toResultRecord);
  const resetAt = statsResetAt(createGameSettings(gameId, port));
  const statistics = game.statistics(results, resetAt);
  return { statistics, achievements: mergeUnlocks(statistics.achievements, unlocks), resetAt, results };
}

/**
 * Store each earned achievement once, dated by the result that earned it (deterministic:
 * the same results always give the same date). `unlockAchievement` is unique per profile,
 * game and achievement, so calling this again, after a replay, an import or on another
 * device, adds nothing. Returns how many were new.
 */
export async function recordAchievements(store: LocalStore, profileId: string, gameId: string, achievements: readonly AchievementStatus[]): Promise<number> {
  let created = 0;
  for (const a of achievements) {
    if (a.earnedAt === null) continue;
    const outcome = await store.unlockAchievement({ profileId, gameId, achievementId: a.id, unlockedAt: new Date(a.earnedAt).toISOString() });
    if (outcome.created) created += 1;
  }
  return created;
}

/** After a game ends: compute the profile's achievements of `game` from its results and store the earned ones. Never throws. */
export async function syncAchievements(store: LocalStore, profileId: string, game: AnyGameModule): Promise<number> {
  try {
    const loaded = await loadStatistics(store, profileId, game);
    return loaded ? await recordAchievements(store, profileId, game.manifest.id, loaded.statistics.achievements) : 0;
  } catch {
    return 0;
  }
}

/**
 * Reset a game's statistics for one profile: only the reset time (the game setting
 * `stats.resetAt`) is written, so later statistics count only later results. No result,
 * save, achievement or other profile's data is deleted or changed. The setting is backed
 * up and exported like any other game setting.
 */
export async function resetStatistics(store: LocalStore, profileId: string, gameId: string, now: number = Date.now()): Promise<void> {
  await store.setSetting({ kind: 'game', profileId, gameId }, STATS_RESET_KEY, now);
}

/** The library card's line for `game` and `profileId`, or null. Never throws. */
export async function loadResultsSummary(store: LocalStore, profileId: string, game: AnyGameModule): Promise<string | null> {
  if (!game.resultsSummary) return null;
  try {
    const gameId = game.manifest.id;
    const [stored, port] = await Promise.all([store.listResults(profileId, { gameId }), loadSettingsPort(store, profileId, gameId)]);
    if (stored.length === 0) return null;
    return game.resultsSummary(stored.map(toResultRecord), createGameSettings(gameId, port));
  } catch {
    return null;
  }
}
