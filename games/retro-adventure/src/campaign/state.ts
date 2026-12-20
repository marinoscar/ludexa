/**
 * The campaign's durable state (#84): only what survives a level. No Phaser
 * object, function, DOM node or asset byte is ever part of it; the validator
 * refuses any field it does not know, so nothing can slip in.
 *
 * Version 2 (#90) adds the active campaign clock (`elapsedMs`, `clockStarted`)
 * and the mode's rules, fixed when the campaign starts (`rules`). Version 3
 * (#91) adds what the checkpoint needs to be resumed honestly: the content
 * pack and engine it was played with, its kind (level start) and the highest
 * level the campaign reached.
 */
export const SAVE_SCHEMA_VERSION = 3;
/** The one checkpoint kind (spec §8.1); #92 decides whether room-safe or exact join it. */
export const CHECKPOINT_KINDS = ['level-start'] as const;
export type CheckpointKind = (typeof CHECKPOINT_KINDS)[number];
/** A pack id, a content version or an engine version: short, plain text. */
export const isContentTag = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+@/-]{0,63}$/.test(v);
export const GAME_ID = 'retro-adventure';
/** The bundled practice pack's id (`fixtures/pack-original/pack.json`): its runs are practice levels, never the campaign. */
export const PRACTICE_PACK_ID = 'ludexa-practice';
export const MAX_LEVEL = 99;

export const ADVENTURE_MODES = [
  { id: 'classic', label: 'Classic' },
  { id: 'relaxed', label: 'Relaxed' },
  { id: 'practice', label: 'Practice' },
  // The training room (#95): the controls, one move at a time; never scored or timed.
  { id: 'training', label: 'Training' },
] as const;
export type AdventureMode = (typeof ADVENTURE_MODES)[number]['id'];
export const isAdventureMode = (v: unknown): v is AdventureMode => ADVENTURE_MODES.some((m) => m.id === v);

export type CampaignStatus = 'playing' | 'won' | 'lost';

/** Classic's countdown: 60 minutes of active play (spec §7.1). */
export const CLASSIC_TIME_LIMIT_MS = 60 * 60 * 1000;
/** What one "Add 15 minutes" adds to a Classic campaign in progress (#205). */
export const TIME_EXTENSION_MS = 15 * 60 * 1000;
/** How many times a campaign can be extended (#205): 60 minutes plus up to 10 more hours. */
export const MAX_TIME_EXTENSIONS = 40;
/** How many extensions a Classic limit holds, or null when it is not 60 minutes plus whole extensions in range. */
export function timeExtensionsOf(timeLimitMs: number | null): number | null {
  if (timeLimitMs === null || timeLimitMs < CLASSIC_TIME_LIMIT_MS) return null;
  const extra = timeLimitMs - CLASSIC_TIME_LIMIT_MS;
  if (extra % TIME_EXTENSION_MS !== 0) return null;
  const count = extra / TIME_EXTENSION_MS;
  return count <= MAX_TIME_EXTENSIONS ? count : null;
}
/** Guard strengths Relaxed offers, in percent of the original (100). */
export const GUARD_STRENGTHS = [25, 50, 75, 100] as const;
export const DEFAULT_RELAXED_STRENGTH = 75;
/** Training's guards, if a room has one, are as gentle as they get (#95). */
export const TRAINING_GUARD_STRENGTH = 25;
/** The clock never claims more than this (about 115 days of play). */
export const MAX_ELAPSED_MS = 10_000_000_000;

/**
 * A mode's rules, copied into the campaign when it starts and kept in its save
 * and result: a later change of a setting applies to the next campaign only.
 */
export interface CampaignRules {
  /** The countdown, or null when running out of time never ends the campaign. Classic: 60 minutes, plus any time the player added (#205). */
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
    case 'training':
      return { timeLimitMs: null, guardStrength: TRAINING_GUARD_STRENGTH, credit: false };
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
  /** The content pack and its version the campaign is played with; null until the first start binds it. */
  readonly contentPackId: string | null;
  readonly contentVersion: string | null;
  /** The legacy engine build that played it (recorded; a level start does not depend on it). */
  readonly engineVersion: string | null;
  /** Where a resume starts: the start of `level`, with `health`. */
  readonly checkpointKind: CheckpointKind;
  /** The highest level this campaign reached. */
  readonly highestLevel: number;
}

/** Runtime events the campaign keeps (the adapter forwards them). */
export type CampaignAction =
  | { readonly type: 'levelStarted'; readonly level: number; readonly health: number; readonly maxHealth: number }
  | { readonly type: 'levelCompleted'; readonly level: number; readonly nextLevel: number; readonly health: number; readonly maxHealth: number; readonly skipped: boolean }
  | { readonly type: 'died'; readonly level: number }
  | { readonly type: 'timerExpired'; readonly level: number }
  | { readonly type: 'campaignCompleted'; readonly level: number }
  /** The player added `TIME_EXTENSION_MS` to a timed campaign in progress (#205). Not a move. */
  | { readonly type: 'timeAdded'; readonly ms: number }
  /** The runtime's active clock, read by the view; it only ever moves forward. Not a move. */
  | { readonly type: 'clockSynced'; readonly elapsedMs: number; readonly clockStarted: boolean }
  /** The view binds the campaign to the content it starts with (once). Not a move. */
  | { readonly type: 'contentBound'; readonly contentPackId: string; readonly contentVersion: string; readonly engineVersion: string };

export interface CampaignOptions {
  readonly mode?: AdventureMode;
  /** Practice only: the level to start on (one the profile has reached). */
  readonly startLevel?: number;
  /** Relaxed only: guard strength, 0–100. */
  readonly guardStrength?: number;
}

export interface CampaignResult {
  /** `abandoned` (#98): ended by the player (a new campaign) after it began; recorded once, never a loss. */
  readonly outcome: 'won' | 'lost' | 'abandoned';
  readonly mode: AdventureMode;
  readonly level: number;
  readonly deaths: number;
  readonly levelsCompleted: number;
  readonly levelsSkipped: number;
  /** Active play time of the campaign. */
  readonly elapsedMs: number;
  readonly rules: CampaignRules;
  /** The highest level reached (#98). */
  readonly highestLevel: number;
  /** The pack it was played with (#98); null when none was bound. Results before #98 have neither field. */
  readonly contentPackId: string | null;
}

export const START_HEALTH = 3;

export const isIntIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Every field of a campaign state, and nothing else. */
export const CAMPAIGN_FIELDS = ['mode', 'level', 'health', 'maxHealth', 'status', 'deaths', 'levelsCompleted', 'levelsSkipped', 'moves', 'elapsedMs', 'clockStarted', 'rules', 'contentPackId', 'contentVersion', 'engineVersion', 'checkpointKind', 'highestLevel'] as const;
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
    ((s.contentPackId === null && s.contentVersion === null) || (isContentTag(s.contentPackId) && isContentTag(s.contentVersion))) &&
    (s.engineVersion === null || isContentTag(s.engineVersion)) &&
    (CHECKPOINT_KINDS as readonly unknown[]).includes(s.checkpointKind) &&
    isIntIn(s.highestLevel, s.level as number, MAX_LEVEL) &&
    // The mode's rules never change inside a campaign, except the time the player adds to
    // Classic (#205): its limit is 60 minutes plus whole extensions; its guards are the original.
    (s.mode !== 'classic' || (timeExtensionsOf(s.rules.timeLimitMs) !== null && s.rules.guardStrength === 100 && s.rules.credit)) &&
    (s.mode !== 'practice' || (s.rules.timeLimitMs === null && !s.rules.credit)) &&
    (s.mode !== 'relaxed' || (s.rules.timeLimitMs === null && s.rules.credit)) &&
    (s.mode !== 'training' || (s.rules.timeLimitMs === null && !s.rules.credit))
  );
}
