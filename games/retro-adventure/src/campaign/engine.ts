import type { GameEngine } from '@ludexa/game-sdk';
import { decodeState } from '@ludexa/game-sdk';

/**
 * The campaign as the Game SDK sees it (#82; the full reducer is #84). The
 * legacy runtime owns everything that happens inside a level; this state is
 * only what survives a level: where the campaign is, the hero's health between
 * levels, and the counts the results screen reads. Pure, like every engine.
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

const isIntIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

function isCampaignState(value: unknown): value is CampaignState {
  if (typeof value !== 'object' || value === null) return false;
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

export const campaignEngine: GameEngine<CampaignState, CampaignAction, CampaignOptions, CampaignResult> = {
  create(options) {
    const mode = options.mode ?? 'classic';
    if (!isAdventureMode(mode)) throw new RangeError(`unknown mode ${String(mode)}`);
    const level = options.startLevel ?? 1;
    if (!isIntIn(level, 1, MAX_LEVEL)) throw new RangeError('startLevel must be an integer from 1 to 99');
    return { mode, level, health: null, maxHealth: START_HEALTH, status: 'playing', deaths: 0, levelsCompleted: 0, levelsSkipped: 0, moves: 0 };
  },

  reduce(state, action) {
    if (state.status !== 'playing') return { error: 'game_over' };
    const moves = state.moves + 1;
    switch (action.type) {
      case 'levelStarted':
        if (!isIntIn(action.level, 1, MAX_LEVEL)) return { error: 'bad_level' };
        return { state: { ...state, level: action.level, maxHealth: clampMax(action.maxHealth, state.maxHealth), moves } };
      case 'levelCompleted': {
        if (action.level !== state.level || !isIntIn(action.nextLevel, 1, MAX_LEVEL)) return { error: 'bad_level' };
        const maxHealth = clampMax(action.maxHealth, state.maxHealth);
        const health = isIntIn(action.health, 1, maxHealth) ? action.health : null;
        return {
          state: {
            ...state,
            level: action.nextLevel,
            health,
            maxHealth,
            levelsCompleted: state.levelsCompleted + (action.skipped ? 0 : 1),
            levelsSkipped: state.levelsSkipped + (action.skipped ? 1 : 0),
            moves,
          },
          events: [{ type: 'levelCompleted', payload: action.level }],
        };
      }
      case 'died':
        // A death restarts the level with full health; the campaign goes on.
        return { state: { ...state, deaths: state.deaths + 1, health: null, moves }, events: [{ type: 'died' }] };
      case 'timerExpired':
        if (state.mode === 'classic') return { state: { ...state, status: 'lost', moves }, events: [{ type: 'lost' }] };
        return { error: 'untimed_mode' };
      case 'campaignCompleted':
        return { state: { ...state, status: 'won', levelsCompleted: state.levelsCompleted + 1, moves }, events: [{ type: 'won' }] };
      default:
        return { error: 'unknown_action' };
    }
  },

  validate: isCampaignState,
  serialize: (state) => ({ ...state }),
  deserialize: (data, version) => decodeState<CampaignState>(campaignEngine, data, version, SAVE_SCHEMA_VERSION, GAME_ID),
  isFinished: (state) => state.status !== 'playing',
  getResult(state) {
    if (state.status === 'playing') return null;
    const { mode, level, deaths, levelsCompleted, levelsSkipped } = state;
    return { outcome: state.status, mode, level, deaths, levelsCompleted, levelsSkipped };
  },
};

function clampMax(reported: unknown, current: number): number {
  return isIntIn(reported, 1, 10) ? reported : current;
}
