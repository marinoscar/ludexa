/* eslint-disable @typescript-eslint/no-explicit-any -- these tests corrupt untyped save payloads on purpose */
import { InvalidStateError, createGameController } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type SaveErrorCode,
  type SolitaireGame,
  SolitaireSaveError,
  createGame,
  deserializeBoard,
  deserializeGame,
  legalMoves,
  migrateGame,
  optionsForMode,
  play,
  serializeGame,
  solitaireEngine,
  solitaireManifest,
  validateGame,
} from '../src';
import v1 from './fixtures/save-v1.json';
import { clone } from './helpers/build';

function playedGame(seed: number, steps: number, scoring: 'standard' | 'vegas' | 'none' = 'standard'): SolitaireGame {
  let g = createGame({ seed, drawMode: 3, scoring });
  for (let i = 0; i < steps; i++) {
    const moves = legalMoves(g.board);
    if (!moves.length) break;
    const r = play(g, moves[(i * 7) % moves.length]);
    if ('error' in r) throw new Error(r.error);
    g = r.game;
  }
  return g;
}

function refusedWith(data: unknown, reason: SaveErrorCode, version = 3): void {
  try {
    deserializeGame(data, version);
  } catch (e) {
    expect(e).toBeInstanceOf(InvalidStateError);
    expect((e as SolitaireSaveError).reason).toBe(reason);
    return;
  }
  throw new Error('accepted an invalid payload');
}

const base = () => clone(serializeGame(playedGame(11, 40))) as any;
const corrupt = (edit: (d: any) => void) => {
  const d = base();
  edit(d);
  return d;
};

describe('save schema v3 (the game)', () => {
  it('round-trips to a deep-equal game, through JSON text', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.nat({ max: 120 }),
        fc.constantFrom('standard' as const, 'vegas' as const, 'none' as const),
        (seed, steps, scoring) => {
          const g = playedGame(seed, steps, scoring);
          const back = solitaireEngine.deserialize(JSON.parse(JSON.stringify(solitaireEngine.serialize(g))), 3);
          expect(back).toEqual(g);
          expect(solitaireEngine.validate(back)).toBe(true);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('the save carries the board, the start, the history, the score and the counters', () => {
    const d = base();
    expect(Object.keys(d).sort()).toEqual(['board', 'everActed', 'hintsUsed', 'history', 'redo', 'redosUsed', 'score', 'start', 'undosUsed']);
    expect(d.history[0]).toEqual({ action: expect.any(Object), record: expect.any(Object), scoreBefore: 0 });
  });

  it.each<[string, (d: any) => void, SaveErrorCode]>([
    ['a tampered score', (d) => (d.score += 5), 'bad-score'],
    ['a tampered scoreBefore', (d) => (d.history[3].scoreBefore = 999), 'bad-score'],
    ['a tampered record', (d) => (d.history[0].record.flipped = 'KS'), 'bad-history'],
    ['an action that is illegal on replay', (d) => (d.history[0].action = { type: 'recycle' }), 'bad-history'],
    ['an action of an unknown type', (d) => (d.history[0].action = { type: 'teleport' }), 'bad-history'],
    ['a dropped history entry', (d) => d.history.splice(2, 1), 'bad-history'],
    ['a board that the history does not reach', (d) => d.history.pop(), 'bad-history'],
    ['a start of another seed', (d) => (d.start.seed = d.start.seed + 1), 'bad-history'],
    ['a broken board', (d) => d.board.tableau[6].pop(), 'card-count'],
    ['a history that is not an array', (d) => (d.history = {}), 'bad-history'],
    ['everActed false with a history', (d) => (d.everActed = false), 'bad-counter'],
    ['negative hintsUsed', (d) => (d.hintsUsed = -1), 'bad-counter'],
    ['fractional hintsUsed', (d) => (d.hintsUsed = 0.5), 'bad-counter'],
  ])('refuses %s', (_name, edit, reason) => {
    refusedWith(corrupt(edit), reason);
  });

  it('refuses a non-object and an unknown version', () => {
    refusedWith('x', 'not-an-object');
    refusedWith(base(), 'unsupported-version', 4);
    expect(validateGame({})).toBe(false);
  });
});

describe('migration from save schema v1 (a bare board)', () => {
  it('a v1 fixture loads as a game with that board, no history and the position’s score', () => {
    const board = deserializeBoard(v1);
    const g = deserializeGame(clone(v1), 1);
    expect(g.board).toEqual(board);
    expect(g.start).toEqual(board);
    expect(g.history).toEqual([]);
    expect(g.everActed).toBe(true); // the fixture is not the plain deal
    expect(g.hintsUsed).toBe(0);
    expect(g.score).toBe(-52 + 5 * board.foundations.flat().length); // Vegas
    // It plays on.
    const r = play(g, legalMoves(g.board)[0]);
    expect('error' in r).toBe(false);
  });

  it('a v1 save of a fresh deal is not counted as played; a Standard one scores 0', () => {
    const g = deserializeGame(createGame({ seed: 8 }).board, 1);
    expect(g).toMatchObject({ everActed: false, score: 0, history: [] });
  });

  it('migrate refuses an invalid v1 payload and an unknown version', () => {
    expect(() => migrateGame({ ...v1, seed: -1 }, 1)).toThrow(InvalidStateError);
    expect(() => migrateGame(v1, 0)).toThrow(SolitaireSaveError);
  });

  it('the SDK controller resumes a v1 save and rewrites it as v3', async () => {
    const store = new InMemorySaveStore();
    const clock = new FakeClock();
    await store.save({
      id: 'old-session',
      profileId: 'player-a',
      gameId: 'solitaire',
      gameVersion: '0.1.0',
      saveSchemaVersion: 1,
      mode: 'draw-3',
      seed: 42,
      state: clone(v1),
      revision: 0,
      status: 'active',
      activeMs: 61_000,
      startedAt: 1,
      updatedAt: 2,
    });
    const game = createGameController({
      manifest: solitaireManifest,
      engine: solitaireEngine,
      store,
      profileId: 'player-a',
      mode: 'draw-3',
      options: optionsForMode('draw-3', { scoring: 'vegas' }),
      clock,
      wallClock: clock,
      newSessionId: sequentialIds(),
    });
    expect(await game.start()).toEqual({ sessionId: 'old-session', resumed: true, discardedInvalidSave: false });
    expect(game.getState()?.board).toEqual(deserializeBoard(v1));
    expect(game.activeMs()).toBe(61_000);
    await game.flush();
    const saved = store.saves.get('old-session')!;
    expect(saved.saveSchemaVersion).toBe(3);
    expect(deserializeGame(saved.state, 3)).toEqual(game.getState());
  });
});
