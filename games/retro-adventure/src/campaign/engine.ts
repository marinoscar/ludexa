import type { GameEngine } from '@ludexa/game-sdk';
import { deserializeCampaign, migrateCampaign, serializeCampaign } from './codec';
import {
  isContentTag,
  isAdventureMode,
  MAX_ELAPSED_MS,
  rulesFor,
  isCampaignState,
  isIntIn,
  MAX_LEVEL,
  MAX_TIME_EXTENSIONS,
  START_HEALTH,
  TIME_EXTENSION_MS,
  timeExtensionsOf,
  type CampaignAction,
  type CampaignOptions,
  type CampaignResult,
  type CampaignState,
} from './state';

export * from './state';
export { deserializeCampaign, migrateCampaign, serializeCampaign } from './codec';

/**
 * The campaign as the Game SDK sees it (#82, #84). The legacy runtime owns
 * everything inside a level; the actions here are the runtime's checkpoint
 * events (a level started, completed, a death, the clock ran out, the
 * campaign ended), never frames or inputs. Each accepted action is one
 * committed revision through the SDK controller. Pure, like every engine.
 *
 * Time (#90): the runtime's active clock advances only with the simulation;
 * the view copies it in (`clockSynced`) and the state keeps the largest value
 * seen, so a pause, a restart or a reload can never refill a Classic countdown.
 * The mode's rules are fixed at `create` from the options (the profile's
 * settings at that moment) and never change inside the campaign, with one
 * exception (#205): the player can add 15 minutes to a timed campaign in
 * progress (`timeAdded`), which raises `rules.timeLimitMs`. The result keeps
 * the raised limit, so statistics can tell an extended run from one that beat
 * the original 60 minutes.
 */
export const campaignEngine: GameEngine<CampaignState, CampaignAction, CampaignOptions, CampaignResult> = {
  create(options) {
    const mode = options.mode ?? 'classic';
    if (!isAdventureMode(mode)) throw new RangeError(`unknown mode ${String(mode)}`);
    const level = options.startLevel ?? 1;
    if (!isIntIn(level, 1, MAX_LEVEL)) throw new RangeError('startLevel must be an integer from 1 to 99');
    // Only Practice starts past the first level; a campaign that counts starts at the beginning.
    if (level !== 1 && mode !== 'practice') throw new RangeError('only practice starts past level 1');
    return {
      mode,
      level,
      health: null,
      maxHealth: START_HEALTH,
      status: 'playing',
      deaths: 0,
      levelsCompleted: 0,
      levelsSkipped: 0,
      moves: 0,
      elapsedMs: 0,
      clockStarted: false,
      rules: rulesFor(mode, options.guardStrength),
      contentPackId: null,
      contentVersion: null,
      engineVersion: null,
      checkpointKind: 'level-start',
      highestLevel: level,
    };
  },

  reduce(state, action) {
    if (state.status !== 'playing') return { error: 'game_over' };
    if (action.type === 'clockSynced') {
      if (!isIntIn(action.elapsedMs, 0, MAX_ELAPSED_MS) || typeof action.clockStarted !== 'boolean') return { error: 'bad_clock' };
      // A stale or restarted runtime never winds the clock back.
      const elapsedMs = Math.max(state.elapsedMs, action.elapsedMs);
      const clockStarted = state.clockStarted || action.clockStarted;
      if (elapsedMs === state.elapsedMs && clockStarted === state.clockStarted) return { error: 'unchanged' };
      return { state: { ...state, elapsedMs, clockStarted } };
    }
    if (action.type === 'timeAdded') {
      if (action.ms !== TIME_EXTENSION_MS) return { error: 'bad_extension' };
      const count = timeExtensionsOf(state.rules.timeLimitMs);
      if (state.rules.timeLimitMs === null || count === null) return { error: 'untimed_mode' };
      if (count >= MAX_TIME_EXTENSIONS) return { error: 'extension_limit' };
      return { state: { ...state, rules: { ...state.rules, timeLimitMs: state.rules.timeLimitMs + TIME_EXTENSION_MS } } };
    }
    if (action.type === 'contentBound') {
      if (!isContentTag(action.contentPackId) || !isContentTag(action.contentVersion) || !isContentTag(action.engineVersion)) return { error: 'bad_content' };
      // A campaign is bound once: another pack never continues it (the view says what it needs).
      if (state.contentPackId !== null) {
        return state.contentPackId === action.contentPackId && state.contentVersion === action.contentVersion && state.engineVersion === action.engineVersion
          ? { error: 'unchanged' }
          : state.contentPackId === action.contentPackId && state.contentVersion === action.contentVersion
            ? { state: { ...state, engineVersion: action.engineVersion } }
            : { error: 'content_mismatch' };
      }
      return { state: { ...state, contentPackId: action.contentPackId, contentVersion: action.contentVersion, engineVersion: action.engineVersion } };
    }
    const moves = state.moves + 1;
    switch (action.type) {
      case 'levelStarted':
        if (!isIntIn(action.level, 1, MAX_LEVEL)) return { error: 'bad_level' };
        return { state: { ...state, level: action.level, highestLevel: Math.max(state.highestLevel, action.level), maxHealth: clampMax(action.maxHealth, state.maxHealth), moves } };
      case 'levelCompleted': {
        if (action.level !== state.level || !isIntIn(action.nextLevel, 1, MAX_LEVEL)) return { error: 'bad_level' };
        const maxHealth = clampMax(action.maxHealth, state.maxHealth);
        const health = isIntIn(action.health, 1, maxHealth) ? action.health : null;
        return {
          state: {
            ...state,
            level: action.nextLevel,
            highestLevel: Math.max(state.highestLevel, action.nextLevel),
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
        if (state.rules.timeLimitMs !== null) {
          return { state: { ...state, status: 'lost', elapsedMs: Math.max(state.elapsedMs, state.rules.timeLimitMs), moves }, events: [{ type: 'lost' }] };
        }
        return { error: 'untimed_mode' };
      case 'campaignCompleted':
        return { state: { ...state, status: 'won', levelsCompleted: state.levelsCompleted + 1, moves }, events: [{ type: 'won' }] };
      default:
        return { error: 'unknown_action' };
    }
  },

  validate: isCampaignState,
  serialize: serializeCampaign,
  deserialize: deserializeCampaign,
  migrate: migrateCampaign,
  isFinished: (state) => state.status !== 'playing',
  getResult(state) {
    if (state.status === 'playing') return null;
    return resultOf(state, state.status);
  },
};

function resultOf(state: CampaignState, outcome: CampaignResult['outcome']): CampaignResult {
  const { mode, level, deaths, levelsCompleted, levelsSkipped, elapsedMs, rules, highestLevel, contentPackId } = state;
  return { outcome, mode, level, deaths, levelsCompleted, levelsSkipped, elapsedMs, rules: { ...rules }, highestLevel, contentPackId };
}

/**
 * The result a campaign ended by the player records (#98), once, through the SDK's `abandon`:
 * a campaign that began (its clock started) and is not the training room. A campaign never
 * started, or Training, records nothing.
 */
export function campaignAbandonResult(state: CampaignState): CampaignResult | null {
  if (state.status !== 'playing' || state.mode === 'training' || !state.clockStarted) return null;
  return resultOf(state, 'abandoned');
}

function clampMax(reported: unknown, current: number): number {
  return isIntIn(reported, 1, 10) ? reported : current;
}
