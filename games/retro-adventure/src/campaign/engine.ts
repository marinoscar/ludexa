import type { GameEngine } from '@ludexa/game-sdk';
import { deserializeCampaign, serializeCampaign } from './codec';
import {
  isAdventureMode,
  isCampaignState,
  isIntIn,
  MAX_LEVEL,
  START_HEALTH,
  type CampaignAction,
  type CampaignOptions,
  type CampaignResult,
  type CampaignState,
} from './state';

export * from './state';
export { deserializeCampaign, serializeCampaign } from './codec';

/**
 * The campaign as the Game SDK sees it (#82, #84). The legacy runtime owns
 * everything inside a level; the actions here are the runtime's checkpoint
 * events (a level started, completed, a death, the clock ran out, the
 * campaign ended), never frames or inputs. Each accepted action is one
 * committed revision through the SDK controller. Pure, like every engine.
 */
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
  serialize: serializeCampaign,
  deserialize: deserializeCampaign,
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
