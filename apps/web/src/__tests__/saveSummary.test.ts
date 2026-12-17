// #91: the library's Resume line comes from the game's own `resumeLine`, never a guess.
import { getGame } from '@ludexa/game-registry';
import type { GameSession } from '@ludexa/local-storage';
import { describe, expect, it } from 'vitest';
import { wrapState } from '../services/envelope';
import { savedGameLine } from '../services/saveSummary';

const session = (gameId: string, state: unknown, saveSchemaVersion: number): GameSession => ({
  id: 's',
  profileId: 'p',
  gameId,
  saveSchemaVersion,
  mode: 'classic',
  seed: 1,
  state: wrapState(state, { gameVersion: '0.1.0', activeMs: 5000, startedAt: 0 }),
  revision: 1,
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('savedGameLine', () => {
  it('says where a Retro Adventure campaign resumes', () => {
    const game = getGame('retro-adventure')!;
    const state = { mode: 'classic', level: 2, health: 2, maxHealth: 3, status: 'playing', deaths: 1, levelsCompleted: 1, levelsSkipped: 0, moves: 4 };
    expect(savedGameLine(game, session('retro-adventure', state, 1))).toBe('Classic · Level 2 · 0:00 · Resume from start of level');
  });

  it('is null for a save the game cannot read and for a game without a line', () => {
    expect(savedGameLine(getGame('retro-adventure')!, session('retro-adventure', { level: 'x' }, 3))).toBeNull();
    expect(savedGameLine(getGame('solitaire')!, session('solitaire', {}, 1))).toBeNull();
  });
});
