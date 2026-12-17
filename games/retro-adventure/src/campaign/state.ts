/**
 * The campaign's durable state (#84): only what survives a level. No Phaser
 * object, function, DOM node or asset byte is ever part of it; the validator
 * refuses any field it does not know, so nothing can slip in.
 */
export const SAVE_SCHEMA_VERSION = 1;
export const GAME_ID = 'retro-adventure';
export const MAX_LEVEL = 99;

export const ADVENTURE_MODES = [
  { id: 'classic', label: 'Classic' },
  { id: 'relaxed', label: 'Relaxed' },
  { id: 'practice', label: 'Practice' },
] as const;
export type AdventureMode = (typeof ADVENTURE_MODES)[number]['id'];
export const isAdventureMode = (v: unknown): v is AdventureMode => ADVENTURE_MODES.some((m) => m.id === v);

export type CampaignStatus = 'playing' | 'won' | 'lost';

export interface CampaignState {
  readonly mode: AdventureMode;
  /** The level the campaign is on (1-based). */
  readonly level: number;
  /** Health to enter `level` with; null is full health. */
  readonly health: number | null;
  readonly maxHealth: number;
  readonly status: CampaignStatus;
  readonly deaths: number;
  readonly levelsCompleted: number;
  readonly levelsSkipped: number;
  /** Runtime events applied (the library's move count). */
  readonly moves: number;
}

/** Runtime events the campaign keeps (the adapter forwards them). */
export type CampaignAction =
  | { readonly type: 'levelStarted'; readonly level: number; readonly health: number; readonly maxHealth: number }
  | { readonly type: 'levelCompleted'; readonly level: number; readonly nextLevel: number; readonly health: number; readonly maxHealth: number; readonly skipped: boolean }
  | { readonly type: 'died'; readonly level: number }
  | { readonly type: 'timerExpired'; readonly level: number }
  | { readonly type: 'campaignCompleted'; readonly level: number };

export interface CampaignOptions {
  readonly mode?: AdventureMode;
  readonly startLevel?: number;
}

export interface CampaignResult {
  readonly outcome: 'won' | 'lost';
  readonly mode: AdventureMode;
  readonly level: number;
  readonly deaths: number;
  readonly levelsCompleted: number;
  readonly levelsSkipped: number;
}

export const START_HEALTH = 3;

export const isIntIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Every field of a campaign state, and nothing else. */
export const CAMPAIGN_FIELDS = ['mode', 'level', 'health', 'maxHealth', 'status', 'deaths', 'levelsCompleted', 'levelsSkipped', 'moves'] as const;

export function isCampaignState(value: unknown): value is CampaignState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  const keys = Object.keys(value);
  if (keys.length !== CAMPAIGN_FIELDS.length || !keys.every((k) => (CAMPAIGN_FIELDS as readonly string[]).includes(k))) return false;
  const s = value as Record<string, unknown>;
  return (
    isAdventureMode(s.mode) &&
    isIntIn(s.level, 1, MAX_LEVEL) &&
    isIntIn(s.maxHealth, 1, 10) &&
    (s.health === null || isIntIn(s.health, 1, s.maxHealth as number)) &&
    (s.status === 'playing' || s.status === 'won' || s.status === 'lost') &&
    isIntIn(s.deaths, 0, 1_000_000) &&
    isIntIn(s.levelsCompleted, 0, MAX_LEVEL) &&
    isIntIn(s.levelsSkipped, 0, MAX_LEVEL) &&
    isIntIn(s.moves, 0, Number.MAX_SAFE_INTEGER)
  );
}
