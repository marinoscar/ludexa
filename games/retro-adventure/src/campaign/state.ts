/**
 * The campaign's durable state (#84): only what survives a level. No Phaser
 * object, function, DOM node or asset byte is ever part of it; the validator
 * refuses any field it does not know, so nothing can slip in.
 *
 * Version 2 (#90) adds the active campaign clock (`elapsedMs`, `clockStarted`)
 * and the mode's rules, fixed when the campaign starts (`rules`).
 */
export const SAVE_SCHEMA_VERSION = 2;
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

/** Classic's countdown: 60 minutes of active play (spec §7.1). */
export const CLASSIC_TIME_LIMIT_MS = 60 * 60 * 1000;
/** Guard strengths Relaxed offers, in percent of the original (100). */
export const GUARD_STRENGTHS = [25, 50, 75, 100] as const;
export const DEFAULT_RELAXED_STRENGTH = 75;
/** The clock never claims more than this (about 115 days of play). */
export const MAX_ELAPSED_MS = 10_000_000_000;

/**
 * A mode's rules, copied into the campaign when it starts and kept in its save
 * and result: a later change of a setting applies to the next campaign only.
 */
export interface CampaignRules {
  /** The countdown, or null when running out of time never ends the campaign. */
  readonly timeLimitMs: number | null;
  /** Guard strength, 0–100 (100 is the original). */
  readonly guardStrength: number;
  /** Whether finishing counts as a completed campaign (Practice does not). */
  readonly credit: boolean;
}

export function rulesFor(mode: AdventureMode, guardStrength?: number): CampaignRules {
  switch (mode) {
    case 'classic':
      return { timeLimitMs: CLASSIC_TIME_LIMIT_MS, guardStrength: 100, credit: true };
    case 'relaxed':
      return { timeLimitMs: null, guardStrength: isGuardStrength(guardStrength) ? guardStrength : DEFAULT_RELAXED_STRENGTH, credit: true };
    case 'practice':
      return { timeLimitMs: null, guardStrength: 100, credit: false };
  }
}

export const isGuardStrength = (v: unknown): v is number => isIntIn(v, 0, 100);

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
  /** Active campaign milliseconds: only foreground play advances it, and it never goes back. */
  readonly elapsedMs: number;
  /** Whether the campaign clock has started (the first level began). */
  readonly clockStarted: boolean;
  readonly rules: CampaignRules;
}

/** Runtime events the campaign keeps (the adapter forwards them). */
export type CampaignAction =
  | { readonly type: 'levelStarted'; readonly level: number; readonly health: number; readonly maxHealth: number }
  | { readonly type: 'levelCompleted'; readonly level: number; readonly nextLevel: number; readonly health: number; readonly maxHealth: number; readonly skipped: boolean }
  | { readonly type: 'died'; readonly level: number }
  | { readonly type: 'timerExpired'; readonly level: number }
  | { readonly type: 'campaignCompleted'; readonly level: number }
  /** The runtime's active clock, read by the view; it only ever moves forward. Not a move. */
  | { readonly type: 'clockSynced'; readonly elapsedMs: number; readonly clockStarted: boolean };

export interface CampaignOptions {
  readonly mode?: AdventureMode;
  /** Practice only: the level to start on (one the profile has reached). */
  readonly startLevel?: number;
  /** Relaxed only: guard strength, 0–100. */
  readonly guardStrength?: number;
}

export interface CampaignResult {
  readonly outcome: 'won' | 'lost';
  readonly mode: AdventureMode;
  readonly level: number;
  readonly deaths: number;
  readonly levelsCompleted: number;
  readonly levelsSkipped: number;
  /** Active play time of the campaign. */
  readonly elapsedMs: number;
  readonly rules: CampaignRules;
}

export const START_HEALTH = 3;

export const isIntIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Every field of a campaign state, and nothing else. */
export const CAMPAIGN_FIELDS = ['mode', 'level', 'health', 'maxHealth', 'status', 'deaths', 'levelsCompleted', 'levelsSkipped', 'moves', 'elapsedMs', 'clockStarted', 'rules'] as const;
const RULE_FIELDS = ['timeLimitMs', 'guardStrength', 'credit'] as const;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

const hasExactly = (v: Record<string, unknown>, fields: readonly string[]): boolean => {
  const keys = Object.keys(v);
  return keys.length === fields.length && keys.every((k) => fields.includes(k));
};

export function isCampaignRules(value: unknown): value is CampaignRules {
  if (!isPlainObject(value) || !hasExactly(value, RULE_FIELDS)) return false;
  return (value.timeLimitMs === null || isIntIn(value.timeLimitMs, 1, MAX_ELAPSED_MS)) && isGuardStrength(value.guardStrength) && typeof value.credit === 'boolean';
}

export function isCampaignState(value: unknown): value is CampaignState {
  if (!isPlainObject(value) || !hasExactly(value, CAMPAIGN_FIELDS)) return false;
  const s = value;
  return (
    isAdventureMode(s.mode) &&
    isIntIn(s.level, 1, MAX_LEVEL) &&
    isIntIn(s.maxHealth, 1, 10) &&
    (s.health === null || isIntIn(s.health, 1, s.maxHealth as number)) &&
    (s.status === 'playing' || s.status === 'won' || s.status === 'lost') &&
    isIntIn(s.deaths, 0, 1_000_000) &&
    isIntIn(s.levelsCompleted, 0, MAX_LEVEL) &&
    isIntIn(s.levelsSkipped, 0, MAX_LEVEL) &&
    isIntIn(s.moves, 0, Number.MAX_SAFE_INTEGER) &&
    isIntIn(s.elapsedMs, 0, MAX_ELAPSED_MS) &&
    typeof s.clockStarted === 'boolean' &&
    isCampaignRules(s.rules) &&
    // The mode's rules never change inside a campaign: Classic is always the original.
    (s.mode !== 'classic' || (s.rules.timeLimitMs === CLASSIC_TIME_LIMIT_MS && s.rules.guardStrength === 100 && s.rules.credit)) &&
    (s.mode !== 'practice' || (s.rules.timeLimitMs === null && !s.rules.credit)) &&
    (s.mode !== 'relaxed' || (s.rules.timeLimitMs === null && s.rules.credit))
  );
}
