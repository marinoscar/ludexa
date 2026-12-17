/**
 * The profile's mode settings (#90), read when a new campaign starts
 * (`defaultOptions`), so a change applies to the next campaign only:
 * - `relaxed.guardStrength`: Relaxed's guard strength (25, 50, 75 or 100);
 * - `progress.highestLevel`: the highest level reached in a campaign that
 *   counts (Classic or Relaxed); Practice may start on any level up to it;
 * - `practice.startLevel`: the level Practice starts on.
 * Small and dependency-free: the library's first chunk imports it.
 */
import type { GameSettings } from '@ludexa/game-sdk';
import { DEFAULT_RELAXED_STRENGTH, GUARD_STRENGTHS, isAdventureMode, isIntIn, MAX_LEVEL, type AdventureMode, type CampaignOptions } from './state';

export const RELAXED_STRENGTH_SETTING = 'relaxed.guardStrength';
export const HIGHEST_LEVEL_SETTING = 'progress.highestLevel';
export const PRACTICE_LEVEL_SETTING = 'practice.startLevel';

type Reader = Pick<GameSettings, 'get'>;

export function readRelaxedStrength(settings: Reader): number {
  const v = settings.get<unknown>(RELAXED_STRENGTH_SETTING, DEFAULT_RELAXED_STRENGTH);
  return (GUARD_STRENGTHS as readonly unknown[]).includes(v) ? (v as number) : DEFAULT_RELAXED_STRENGTH;
}

export function readHighestLevel(settings: Reader): number {
  const v = settings.get<unknown>(HIGHEST_LEVEL_SETTING, 1);
  return isIntIn(v, 1, MAX_LEVEL) ? v : 1;
}

/** Practice's start level, never past the highest level reached. */
export function readPracticeLevel(settings: Reader): number {
  const v = settings.get<unknown>(PRACTICE_LEVEL_SETTING, 1);
  return isIntIn(v, 1, MAX_LEVEL) ? Math.min(v, readHighestLevel(settings)) : 1;
}

/** A new campaign's options from the mode and the profile's settings at this moment. */
export function campaignOptions(mode: string, settings: Reader): CampaignOptions {
  const m: AdventureMode = isAdventureMode(mode) ? mode : 'classic';
  if (m === 'relaxed') return { mode: m, guardStrength: readRelaxedStrength(settings) };
  if (m === 'practice') return { mode: m, startLevel: readPracticeLevel(settings) };
  return { mode: m };
}
