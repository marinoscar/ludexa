import { createGameSettings, newGameSetup } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import {
  createGame,
  DEFAULT_PREFERENCES,
  displayScore,
  finishPolicy,
  formatScore,
  pendingChanges,
  preferredMode,
  preferredOptions,
  readPreferences,
  solitaireModule,
} from '../src';

const settingsOf = (values: Record<string, unknown> = {}) =>
  createGameSettings('solitaire', new InMemorySettings(Object.fromEntries(Object.entries(values).map(([k, v]) => [`game.solitaire.${k}`, v]))));

describe('Solitaire preferences (#26)', () => {
  it('need no setup: Draw 1, Standard, untimed, timer shown, hints on, auto-finish offered', () => {
    expect(readPreferences(settingsOf())).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES).toEqual({ drawMode: 'draw-1', scoring: 'standard', timed: false, showTimer: true, hints: true, autoFinish: 'ask' });
    expect(newGameSetup(solitaireModule, settingsOf())).toEqual({ mode: 'draw-1', options: { drawMode: 1, scoring: 'standard', timed: false } });
  });

  it('fall back to the default for a missing, unknown or mistyped value (failure path)', () => {
    const p = readPreferences(settingsOf({ drawMode: 'draw-7', scoring: 'poker', timed: 'yes', showTimer: 0, hints: null, autoFinish: 'sometimes' }));
    expect(p).toEqual(DEFAULT_PREFERENCES);
  });

  it('draw mode: a new game opens in the saved mode (the SDK defaultMode)', () => {
    const settings = settingsOf({ drawMode: 'draw-3' });
    expect(preferredMode(settings)).toBe('draw-3');
    const setup = newGameSetup(solitaireModule, settings);
    expect(setup.mode).toBe('draw-3');
    expect(createGame({ ...setup.options, seed: 5 }).board.drawMode).toBe(3);
    // The mode the player asked for still wins (the library's Draw 1 button).
    expect(newGameSetup(solitaireModule, settings, 'draw-1').options.drawMode).toBe(1);
  });

  it('scoring: a new game is dealt with the saved scoring (Vegas starts at -52)', () => {
    const { options } = newGameSetup(solitaireModule, settingsOf({ scoring: 'vegas' }));
    const game = createGame({ ...options, seed: 5 });
    expect(game.board.scoring).toBe('vegas');
    expect(formatScore('vegas', displayScore(game, 0))).toBe('−52 points');
    expect(newGameSetup(solitaireModule, settingsOf({ scoring: 'none' })).options.scoring).toBe('none');
  });

  it('Timed: a new Standard game is timed; Timed never applies to Vegas or None', () => {
    expect(preferredOptions('draw-1', settingsOf({ timed: true })).timed).toBe(true);
    const game = createGame({ ...preferredOptions('draw-1', settingsOf({ timed: true })), seed: 5 });
    expect(game.board.timed).toBe(true);
    expect(preferredOptions('draw-1', settingsOf({ timed: true, scoring: 'vegas' })).timed).toBe(false);
  });

  it('auto-finish: offer (default), always (finishes at once) or off (never shown), and nothing before the point', () => {
    expect(finishPolicy({ autoFinish: 'ask' }, true)).toBe('offer');
    expect(finishPolicy({ autoFinish: 'always' }, true)).toBe('auto');
    expect(finishPolicy({ autoFinish: 'off' }, true)).toBe('none');
    expect(finishPolicy({ autoFinish: 'always' }, false)).toBe('none');
    expect(finishPolicy(readPreferences(settingsOf({ autoFinish: 'off' })), true)).toBe('none');
  });

  it('pending changes: only a differing draw mode, scoring or Timed needs a new deal', () => {
    const current = { drawMode: 1 as const, scoring: 'standard' as const, timed: false };
    expect(pendingChanges(current, DEFAULT_PREFERENCES)).toEqual({ drawMode: false, scoring: false });
    expect(pendingChanges(current, { ...DEFAULT_PREFERENCES, drawMode: 'draw-3' })).toEqual({ drawMode: true, scoring: false });
    expect(pendingChanges(current, { ...DEFAULT_PREFERENCES, scoring: 'vegas' })).toEqual({ drawMode: false, scoring: true });
    expect(pendingChanges(current, { ...DEFAULT_PREFERENCES, timed: true })).toEqual({ drawMode: false, scoring: true });
    // Timed is ignored with Vegas, so Vegas + timed against a Vegas game is no change.
    expect(pendingChanges({ ...current, scoring: 'vegas' }, { ...DEFAULT_PREFERENCES, scoring: 'vegas', timed: true }).scoring).toBe(false);
  });
});
