import { describe, expect, it } from 'vitest';
import { STATS_RESET_KEY, createGameSettings, sinceReset, statsResetAt } from '../src';
import { InMemorySettings } from '../src/testing';

describe('statistics reset (#27)', () => {
  it('reads the reset time from the game settings, null when never reset or not a number', () => {
    const port = new InMemorySettings({});
    const settings = createGameSettings('cards', port);
    expect(statsResetAt(settings)).toBeNull();
    void settings.set(STATS_RESET_KEY, 'soon');
    expect(statsResetAt(settings)).toBeNull();
    void settings.set(STATS_RESET_KEY, 1_000);
    expect(statsResetAt(settings)).toBe(1_000);
    expect(port.get('game.cards.stats.resetAt')).toBe(1_000);
  });

  it('keeps the results that ended after the reset, all without one', () => {
    const results = [{ finishedAt: 999 }, { finishedAt: 1_000 }, { finishedAt: 1_001 }];
    expect(sinceReset(results, null)).toHaveLength(3);
    expect(sinceReset(results, 1_000)).toEqual([{ finishedAt: 1_001 }]);
  });
});
