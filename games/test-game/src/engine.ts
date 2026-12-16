import type { GameEngine, Rng } from '@ludexa/game-sdk';
import { decodeState } from '@ludexa/game-sdk';

/**
 * Tally: reach the target exactly by taking dealt numbers.
 *
 * The deck (1 to 9, twice) is shuffled once at `create`. The next number is
 * face up. `take` adds it to the total; `skip` discards it (at most
 * `maxSkips` times). Hitting the target wins; going over it, or running out of
 * numbers, loses.
 */
export const SAVE_SCHEMA_VERSION = 2;
export const DEFAULT_TARGET = 15;
export const DEFAULT_SKIPS = 3;

export type TallyStatus = 'playing' | 'won' | 'lost';

export interface TallyState {
  readonly target: number;
  readonly deck: readonly number[];
  readonly total: number;
  readonly taken: readonly number[];
  readonly skipsLeft: number;
  readonly moves: number;
  readonly status: TallyStatus;
}

export type TallyAction = { readonly type: 'take' } | { readonly type: 'skip' };

export interface TallyOptions {
  readonly target?: number;
  readonly skips?: number;
}

export interface TallyResult {
  readonly outcome: 'won' | 'lost';
  readonly total: number;
  readonly target: number;
  readonly moves: number;
}

const isIntIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

function statusOf(total: number, target: number, deckLeft: number): TallyStatus {
  if (total === target) return 'won';
  if (total > target || deckLeft === 0) return 'lost';
  return 'playing';
}

function isTallyState(value: unknown): value is TallyState {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  if (!isIntIn(s.target, 1, 90) || !isIntIn(s.total, 0, 200) || !isIntIn(s.skipsLeft, 0, 18)) return false;
  if (!isIntIn(s.moves, 0, 18)) return false;
  if (!Array.isArray(s.deck) || !Array.isArray(s.taken)) return false;
  if (!s.deck.every((n) => isIntIn(n, 1, 9)) || !s.taken.every((n) => isIntIn(n, 1, 9))) return false;
  if (s.deck.length + s.moves !== 18) return false;
  if (s.taken.reduce((a: number, b: number) => a + b, 0) !== s.total) return false;
  if (s.status !== 'playing' && s.status !== 'won' && s.status !== 'lost') return false;
  return s.status === statusOf(s.total, s.target, s.deck.length);
}

export const tallyEngine: GameEngine<TallyState, TallyAction, TallyOptions, TallyResult> = {
  create(options: TallyOptions, rng: Rng): TallyState {
    const target = options.target ?? DEFAULT_TARGET;
    const skips = options.skips ?? DEFAULT_SKIPS;
    if (!isIntIn(target, 1, 90)) throw new RangeError('target must be an integer from 1 to 90');
    if (!isIntIn(skips, 0, 18)) throw new RangeError('skips must be an integer from 0 to 18');
    const numbers = Array.from({ length: 18 }, (_, i) => (i % 9) + 1);
    return { target, deck: rng.shuffle(numbers), total: 0, taken: [], skipsLeft: skips, moves: 0, status: 'playing' };
  },

  reduce(state, action) {
    if (state.status !== 'playing') return { error: 'game_over' };
    const next = state.deck[0];
    if (next === undefined) return { error: 'no_numbers_left' };
    const deck = state.deck.slice(1);
    if (action.type === 'take') {
      const total = state.total + next;
      const status = statusOf(total, state.target, deck.length);
      return {
        state: { ...state, deck, total, taken: [...state.taken, next], moves: state.moves + 1, status },
        events: [{ type: 'took', payload: next }, ...(status === 'playing' ? [] : [{ type: status }])],
      };
    }
    if (action.type === 'skip') {
      if (state.skipsLeft === 0) return { error: 'no_skips_left' };
      const status = statusOf(state.total, state.target, deck.length);
      return {
        state: { ...state, deck, skipsLeft: state.skipsLeft - 1, moves: state.moves + 1, status },
        events: [{ type: 'skipped', payload: next }, ...(status === 'playing' ? [] : [{ type: status }])],
      };
    }
    return { error: 'unknown_action' };
  },

  validate: isTallyState,

  serialize(state) {
    return { ...state, deck: [...state.deck], taken: [...state.taken] };
  },

  /** Version 1 had no skips: it migrates to version 2 with none left. */
  migrate(data, fromVersion) {
    if (fromVersion === 1 && typeof data === 'object' && data !== null) {
      return { ...(data as object), skipsLeft: 0 };
    }
    return data;
  },

  deserialize(data, saveSchemaVersion) {
    return decodeState<TallyState>(tallyEngine, data, saveSchemaVersion, SAVE_SCHEMA_VERSION, 'test-game');
  },

  isFinished: (state) => state.status !== 'playing',

  getResult(state) {
    if (state.status === 'playing') return null;
    return { outcome: state.status, total: state.total, target: state.target, moves: state.moves };
  },
};
