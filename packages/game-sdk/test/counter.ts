// A minimal engine for controller tests (the full game lives in games/test-game).
import type { GameEngine, GameManifest } from '../src';
import { decodeState } from '../src';

export interface CounterState {
  readonly count: number;
  readonly goal: number;
  readonly start: number;
}
export type CounterAction = { readonly type: 'add'; readonly n: number };
export interface CounterResult {
  readonly count: number;
}

const valid = (v: unknown): v is CounterState => {
  const s = v as CounterState;
  return typeof v === 'object' && v !== null && Number.isInteger(s.count) && Number.isInteger(s.goal) && Number.isInteger(s.start);
};

export const counterEngine: GameEngine<CounterState, CounterAction, { goal?: number }, CounterResult> = {
  create: (options, rng) => ({ count: 0, goal: options.goal ?? 10, start: rng.int(100) }),
  reduce(state, action) {
    if (state.count >= state.goal) return { error: 'game_over' };
    if (action.n <= 0) return { error: 'must_add_positive' };
    return { state: { ...state, count: state.count + action.n }, events: [{ type: 'added', payload: action.n }] };
  },
  validate: valid,
  serialize: (s) => ({ ...s }),
  deserialize: (data, version) => decodeState<CounterState>(counterEngine, data, version, 1, 'counter'),
  isFinished: (s) => s.count >= s.goal,
  getResult: (s) => (s.count >= s.goal ? { count: s.count } : null),
};

export const counterManifest: GameManifest = {
  id: 'counter',
  name: 'Counter',
  version: '1.0.0',
  saveSchemaVersion: 1,
  category: 'test',
  modes: [{ id: 'classic', label: 'Classic' }],
  offline: true,
  description: 'Counts.',
  tile: { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"/>', alt: 'A blank tile.' },
  theme: {
    id: 'counter',
    mode: 'light',
    colors: {
      ground: '#FFFFFF',
      surface: '#FFFFFF',
      raised: '#EEEEEE',
      divider: '#DDDDDD',
      text: '#111111',
      muted: '#555555',
      primary: '#0E7C66',
      onPrimary: '#FFFFFF',
      accent: '#FFB020',
    },
  },
};
