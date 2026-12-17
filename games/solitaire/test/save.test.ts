/* eslint-disable @typescript-eslint/no-explicit-any -- these tests corrupt untyped save payloads on purpose */
import { InvalidStateError } from '@ludexa/game-sdk';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type SaveErrorCode,
  SolitaireSaveError,
  create,
  deserializeBoard,
  deserializeGame,
  legalMoves,
  reduce,
  serializeBoard,
  validate,
} from '../src/engine';
import { clone } from './helpers/build';

// The board's own format (the whole v1 save; `board` and `start` of a v2 save).
const serialize = serializeBoard;
const deserialize = (data: unknown, version = 1) => (version === 1 ? deserializeBoard(data) : deserializeGame(data, version));

function played(seed: number, steps: number) {
  let s = create({ seed, drawMode: 3, scoring: 'vegas' });
  for (let i = 0; i < steps; i++) {
    const moves = legalMoves(s);
    if (!moves.length) break;
    const r = reduce(s, moves[(i * 7) % moves.length]);
    if ('error' in r) throw new Error(r.error);
    s = r.state;
  }
  return s;
}

function refusedWith(data: unknown, code: SaveErrorCode, version = 1): void {
  try {
    deserialize(data, version);
  } catch (e) {
    expect(e).toBeInstanceOf(SolitaireSaveError);
    expect((e as SolitaireSaveError).reason).toBe(code);
    expect(e).toBeInstanceOf(InvalidStateError);
    return;
  }
  throw new Error('accepted an invalid payload');
}

/** A serialized save, changed by `edit`. */
function corrupt(edit: (d: any) => void): unknown {
  const d = clone(serialize(played(11, 40))) as any;
  edit(d);
  return d;
}

describe('board serialize / deserialize (save schema v1 shape)', () => {
  it('round-trips to a deep-equal state, through JSON text', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.nat({ max: 150 }), (seed, steps) => {
        const s = played(seed, steps);
        const text = JSON.stringify(serializeBoard(s));
        expect(deserializeBoard(JSON.parse(text))).toEqual(s);
      }),
      { numRuns: 100 },
    );
  });

  it('drops unknown fields and returns a fresh object', () => {
    const s = create({ seed: 5 });
    const data = { ...(serialize(s) as object), extra: 'x' };
    const back = deserialize(data);
    expect(back).toEqual(s);
    expect(back).not.toHaveProperty('extra');
  });

  it('validate is a type guard over the same checks', () => {
    expect(validate(create({ seed: 5 }))).toBe(true);
    expect(validate({})).toBe(false);
  });

  it.each<[string, unknown, SaveErrorCode]>([
    ['not an object', 'hello', 'not-an-object'],
    ['null', null, 'not-an-object'],
    ['an array', [], 'not-an-object'],
    ['another deal algorithm', corrupt((d) => (d.dealAlgorithm = 2)), 'bad-deal-algorithm'],
    ['a negative seed', corrupt((d) => (d.seed = -4)), 'bad-seed'],
    ['a string seed', corrupt((d) => (d.seed = '42')), 'bad-seed'],
    ['draw mode 2', corrupt((d) => (d.drawMode = 2)), 'bad-mode'],
    ['an unknown scoring mode', corrupt((d) => (d.scoring = 'casino')), 'bad-mode'],
    ['a missing timed flag', corrupt((d) => delete d.timed), 'bad-mode'],
    ['six tableau columns', corrupt((d) => d.tableau.pop()), 'bad-pile'],
    ['a stock that is not an array', corrupt((d) => (d.stock = {})), 'bad-pile'],
    ['a card with rank 14', corrupt((d) => (d.tableau[6][0].rank = 14)), 'bad-card'],
    ['a card with suit X', corrupt((d) => (d.tableau[6][0].suit = 'X')), 'bad-card'],
    ['a lost card', corrupt((d) => d.tableau[6].shift()), 'card-count'],
    ['an extra card', corrupt((d) => d.stock.unshift({ suit: 'S', rank: 1, faceUp: false })), 'card-count'],
    ['a duplicated card', corrupt((d) => (d.tableau[6][0] = { ...d.tableau[5][0] })), 'duplicate-card'],
    ['a face-up stock card', corrupt((d) => (d.stock[0].faceUp = true)), 'face-up-misplaced'],
    ['a face-down waste card', corrupt((d) => d.waste.length && (d.waste[0].faceUp = false)), 'face-down-misplaced'],
    ['a negative pass', corrupt((d) => ((d.pass = 0), (d.recycles = -1))), 'bad-pass'],
    ['a pass beyond the Vegas draw 3 limit', corrupt((d) => ((d.pass = 4), (d.recycles = 3))), 'bad-pass'],
    ['recycles out of step with pass', corrupt((d) => (d.recycles = d.pass)), 'bad-pass'],
    ['a waste fan larger than the draw', corrupt((d) => (d.wasteFan = 4)), 'bad-waste-fan'],
  ])('refuses %s', (_name, data, code) => {
    refusedWith(data, code);
  });

  it('refuses a face-down card above a face-up one, a broken run and a broken foundation', () => {
    const s = serialize(create({ seed: 9 })) as any;

    const flipped = clone(s);
    const t1 = flipped.tableau[1];
    flipped.tableau[1] = [{ ...t1[1], faceUp: true }, { ...t1[0], faceUp: false }];
    refusedWith(flipped, 'face-down-misplaced');

    // All of T6 face up: seven random cards are not a descending alternating run.
    const run = clone(s);
    run.tableau[6] = run.tableau[6].map((c: any) => ({ ...c, faceUp: true }));
    refusedWith(run, 'bad-run');

    // A foundation that does not start with an Ace.
    const notAce = clone(s);
    const i = notAce.stock.findIndex((c: any) => c.rank !== 1);
    const [card] = notAce.stock.splice(i, 1);
    notAce.foundations[0].push({ ...card, faceUp: true });
    refusedWith(notAce, 'bad-foundation');

    // A face-down foundation card.
    const down = clone(s);
    const j = down.stock.findIndex((c: any) => c.rank === 1);
    const [ace] = down.stock.splice(j, 1);
    down.foundations[0].push(ace);
    refusedWith(down, 'face-down-misplaced');
  });

  it('refuses another save schema version', () => {
    refusedWith(serialize(create({ seed: 1 })), 'unsupported-version', 3);
  });

  it('a refused payload can be recovered by starting the same deal again', () => {
    const data = corrupt((d) => d.tableau[6].shift());
    expect(() => deserialize(data)).toThrow(SolitaireSaveError);
    const seed = (data as { seed: number }).seed;
    expect(validate(create({ seed, drawMode: 3, scoring: 'vegas' }))).toBe(true);
  });
});
