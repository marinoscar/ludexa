/**
 * Auto-finish (design record 5.4, issue #24): offered only when the win is certain
 * (stock and waste empty, every tableau card face up), it always wins, in every mode,
 * and the final state and score are the same whether the moves are played one by one
 * (the animation) or at once (skipped).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Card,
  type SolitaireAction,
  type SolitaireGame,
  type SolitaireState,
  autoFinishAction,
  autoFinishActions,
  canAutoFinish,
  cardsOnFoundations,
  createGame,
  displayScore,
  finishFrames,
  finishGame,
  gameFromBoard,
  isWon,
  legalMoves,
  play,
  reduce,
  scoreOf,
  scoreResult,
  gameResult,
} from '../src';
import { board } from './helpers/board';
import { buildsOn } from '../src/engine/cards';
import fixture from './fixtures/winning-game.json';

const ENDGAME = `
  F0: AC 2C 3C
  F1: AD 2D 3D 4D
  F2: AH 2H
  F3: AS 2S 3S
  T0: KC QH JC 10H 9C 8H 7C 6H 5C 4H
  T1: KD QS JD 10S 9D 8S 7D 6S 5D 4S
  T2: KH QC JH 10C 9H 8C 7H 6C 5H 4C 3H
  T3: KS QD JS 10D 9S 8D 7S 6D 5S
`;

/** The fixture's game after `n` actions. */
function fixtureAfter(n: number, scoring: 'standard' | 'vegas' | 'none' = 'standard', timed = false): SolitaireGame {
  let g = createGame({ seed: fixture.seed, drawMode: fixture.drawMode as 1, scoring, timed });
  for (const action of fixture.actions.slice(0, n)) {
    const r = play(g, action as SolitaireAction);
    if ('error' in r) throw new Error(r.error);
    g = r.game;
  }
  return g;
}

/** The first point of the fixture where auto-finish is offered. */
const FIRST_OFFER = fixture.actions.findIndex((_, i) => canAutoFinish(fixtureAfter(i).board));

describe('canAutoFinish (5.4)', () => {
  it('is offered with the stock and waste empty and every tableau card face up', () => {
    expect(canAutoFinish(board(ENDGAME))).toBe(true);
  });

  it('is not offered with a card in the stock, on the waste, or face down', () => {
    expect(canAutoFinish(board(`${ENDGAME}\nstock: 3s`.replace('F3: AS 2S 3S', 'F3: AS 2S')))).toBe(false);
    expect(canAutoFinish(board(`${ENDGAME}\nwaste: 3S`.replace('F3: AS 2S 3S', 'F3: AS 2S')))).toBe(false);
    expect(canAutoFinish(board(ENDGAME.replace('T1: KD', 'T1: kd')))).toBe(false);
  });

  it('is not offered on a fresh deal or a won game', () => {
    expect(canAutoFinish(createGame({ seed: 7 }).board)).toBe(false);
    expect(canAutoFinish(fixtureAfter(fixture.actions.length).board)).toBe(false);
  });

  it('is not offered with a limited Vegas pass and cards still in the stock (that game can be lost)', () => {
    const s = board(`${ENDGAME.replace('F3: AS 2S 3S', 'F3: AS 2S')}\nstock: 3s\nmode: vegas pass1`);
    expect(canAutoFinish(s)).toBe(false);
    expect(autoFinishAction(s)).toBeNull();
    expect(autoFinishActions(s)).toEqual([]);
  });
});

describe('autoFinishAction (5.4 playback order)', () => {
  it('takes the lowest-ranked top card, ties to the lowest column', () => {
    // Tops: 4H (T0), 4S (T1), 3H (T2), 5S (T3). Hearts foundation holds 2H: 3H goes first.
    expect(autoFinishAction(board(ENDGAME))).toEqual({ type: 'move', from: 'T2', to: 'F2' });
    // Two 4s could go (4H after 3H; 4S): the lowest column wins the tie.
    const s = board(ENDGAME.replace('F2: AH 2H', 'F2: AH 2H 3H').replace(' 4C 3H', ' 4C'));
    expect(autoFinishAction(s)).toEqual({ type: 'move', from: 'T0', to: 'F2' });
  });

  it('sends an Ace to the lowest empty foundation', () => {
    const s = board(`
      F1: AD
      T0: 2D
      T1: AS
    `);
    expect(autoFinishAction(s)).toEqual({ type: 'move', from: 'T1', to: 'F0' });
  });

  it('plays every remaining card, one action per card, and wins', () => {
    const s = board(ENDGAME);
    const actions = autoFinishActions(s);
    expect(actions).toHaveLength(52 - cardsOnFoundations(s));
    let b = s;
    for (const a of actions) {
      const r = reduce(b, a);
      if ('error' in r) throw new Error(r.error);
      b = r.state;
    }
    expect(isWon(b)).toBe(true);
  });
});

/** All-face-up endgames: from the won position, put foundation tops back on the tableau by legal reverse moves. */
function endgameFrom(picks: readonly number[], scoring: 'standard' | 'vegas' | 'none', drawMode: 1 | 3): SolitaireState {
  const foundations: Card[][] = (['C', 'D', 'H', 'S'] as const).map((suit) =>
    Array.from({ length: 13 }, (_, i) => ({ suit, rank: (i + 1) as Card['rank'], faceUp: true })),
  );
  const tableau: Card[][] = [[], [], [], [], [], [], []];
  for (const pick of picks) {
    const options: [number, number][] = [];
    foundations.forEach((f, fi) => {
      const c = f.at(-1);
      if (!c) return;
      tableau.forEach((col, ti) => {
        const t = col.at(-1);
        if (t ? buildsOn(c, t) : c.rank === 13) options.push([fi, ti]);
      });
    });
    if (options.length === 0) break;
    const [fi, ti] = options[pick % options.length]!;
    tableau[ti]!.push(foundations[fi]!.pop()!);
  }
  return {
    ...board(`mode: draw${drawMode} ${scoring}`),
    drawMode,
    scoring,
    foundations: foundations as unknown as SolitaireState['foundations'],
    tableau: tableau as unknown as SolitaireState['tableau'],
  };
}

describe('auto-finish is never offered in a position that can still be lost', () => {
  it('every offered position finishes with a win (fast-check over all-face-up endgames, every mode)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat(), { minLength: 1, maxLength: 60 }),
        fc.constantFrom('standard' as const, 'vegas' as const, 'none' as const),
        fc.constantFrom(1 as const, 3 as const),
        (picks, scoring, drawMode) => {
          const s = endgameFrom(picks, scoring, drawMode);
          if (isWon(s)) return;
          expect(canAutoFinish(s)).toBe(true);
          const done = finishGame(gameFromBoard(s));
          expect(isWon(done.board)).toBe(true);
          expect(done.history).toHaveLength(52 - cardsOnFoundations(s));
        },
      ),
      { numRuns: 300 },
    );
  });

  it('is never offered where a card is unseen, along random legal walks', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.array(fc.nat(), { maxLength: 200 }), (seed, steps) => {
        let s = createGame({ seed }).board;
        for (const pick of steps) {
          const hidden = s.stock.length + s.waste.length + s.tableau.flat().filter((c) => !c.faceUp).length;
          expect(canAutoFinish(s)).toBe(hidden === 0 && !isWon(s));
          if (canAutoFinish(s)) expect(isWon(finishGame(gameFromBoard(s)).board)).toBe(true);
          const moves = legalMoves(s);
          if (moves.length === 0) break;
          const r = reduce(s, moves[pick % moves.length]!);
          if ('error' in r) throw new Error(r.error);
          s = r.state;
        }
      }),
      { numRuns: 100 },
    );
  });

  it('the scripted winning game is offered auto-finish before its end, and finishing wins', () => {
    expect(FIRST_OFFER).toBeGreaterThan(0);
    for (let i = FIRST_OFFER; i < fixture.actions.length; i++) {
      const g = fixtureAfter(i);
      expect(canAutoFinish(g.board)).toBe(true);
      expect(isWon(finishGame(g).board)).toBe(true);
    }
  });
});

describe('the final score is the same with and without the animation', () => {
  for (const [scoring, timed] of [['standard', false], ['standard', true], ['vegas', false], ['none', false]] as const) {
    it(`${scoring}${timed ? ', timed' : ''}: playing the frames one by one equals finishing at once`, () => {
      // Vegas draw 1 has one pass, which the fixture does not keep to: its endgame is built.
      const g = scoring === 'vegas' ? gameFromBoard(board(`${ENDGAME}\nmode: vegas`)) : fixtureAfter(FIRST_OFFER, scoring, timed);
      const { actions, frames } = finishFrames(g);
      // One by one, as the animation dispatches them.
      let oneByOne = g;
      actions.forEach((a, i) => {
        const r = play(oneByOne, a);
        if ('error' in r) throw new Error(r.error);
        oneByOne = r.game;
        expect(r.game).toEqual(frames[i]);
      });
      const atOnce = finishGame(g);
      expect(atOnce).toEqual(oneByOne);
      expect(atOnce.score).toBe(scoreOf(scoring, 1, atOnce.history.map((e) => e.record), gameFromBoard(atOnce.start).score));
      // The same game and active time give the same final score (section 3.6).
      const ms = 125_400;
      expect(displayScore(atOnce, ms)).toBe(displayScore(oneByOne, ms));
      expect(scoreResult(gameResult(atOnce)!, ms)).toEqual(scoreResult(gameResult(oneByOne)!, ms));
      if (scoring === 'vegas') expect(atOnce.score).toBe(208);
      if (scoring === 'standard') {
        // Each card to a foundation +10 (5.4).
        expect(atOnce.score).toBe(g.score + 10 * actions.length);
      }
    });
  }

  it('the playback ends on the won game and never changes the game it starts from', () => {
    const g = fixtureAfter(FIRST_OFFER);
    const copy = JSON.parse(JSON.stringify(g));
    const { frames } = finishFrames(g);
    expect(JSON.parse(JSON.stringify(g))).toEqual(copy);
    expect(isWon(frames.at(-1)!.board)).toBe(true);
    expect(finishFrames(createGame({ seed: 3 }))).toEqual({ actions: [], frames: [] });
  });
});

describe('auto-flip (R8)', () => {
  it('turns the uncovered face-down card up in the same action, +5, and undo turns it back', () => {
    const g = gameFromBoard(board(`
      T0: 5s 9c 8H
      T1: 9S
    `));
    const r = play(g, { type: 'move', from: 'T0', to: 'T1', count: 1 });
    if ('error' in r) throw new Error(r.error);
    expect(r.game.board.tableau[0].map((c) => c.faceUp)).toEqual([false, true]);
    expect(r.records[0]!.flipped).toBe('9C');
    expect(r.game.score).toBe(5);
    expect(r.game.history).toHaveLength(1);
    const u = play(r.game, { type: 'undo' });
    if ('error' in u) throw new Error(u.error);
    expect(u.game.board.tableau[0].map((c) => c.faceUp)).toEqual([false, false, true]);
    expect(u.game.score).toBe(0);
  });
});
