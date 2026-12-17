import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PILE_IDS,
  TABLEAU_IDS,
  type SolitaireAction,
  type SolitaireState,
  buildsOn,
  create,
  isRed,
  legalMoves,
  parseState,
  reduce,
} from '../src/engine';
import { clone, deepFreeze } from './helpers/build';

const seedArb = fc.integer({ min: 0, max: 0xffffffff });
const modesArb = fc.record({
  drawMode: fc.constantFrom(1 as const, 3 as const),
  scoring: fc.constantFrom('standard' as const, 'vegas' as const, 'none' as const),
});
/** A walk: each step picks one of the legal actions by index. */
const walkArb = fc.array(fc.nat(), { minLength: 0, maxLength: 200 });

function allCards(s: SolitaireState) {
  return [s.stock, s.waste, ...s.foundations, ...s.tableau].flat();
}

function checkInvariants(s: SolitaireState): void {
  const cards = allCards(s);
  expect(cards).toHaveLength(52);
  expect(new Set(cards.map((c) => `${c.rank}${c.suit}`)).size).toBe(52);
  for (const f of s.foundations) {
    f.forEach((c, i) => {
      expect(c.rank).toBe(i + 1);
      expect(c.suit).toBe(f[0].suit);
    });
  }
  for (const col of s.tableau) {
    const up = col.filter((c) => c.faceUp);
    const firstUp = col.findIndex((c) => c.faceUp);
    if (col.length > 0) expect(col[col.length - 1].faceUp).toBe(true); // R8: never a face-down top
    if (firstUp >= 0) expect(col.slice(firstUp).every((c) => c.faceUp)).toBe(true);
    for (let i = 1; i < up.length; i++) {
      expect(up[i].rank).toBe(up[i - 1].rank - 1);
      expect(isRed(up[i].suit)).not.toBe(isRed(up[i - 1].suit));
      expect(buildsOn(up[i], up[i - 1])).toBe(true);
    }
  }
  expect(() => parseState(s)).not.toThrow();
}

function walk(seed: number, modes: { drawMode: 1 | 3; scoring: 'standard' | 'vegas' | 'none' }, steps: number[], each?: (s: SolitaireState) => void) {
  let s = create({ seed, ...modes });
  for (const pick of steps) {
    const moves = legalMoves(s);
    if (moves.length === 0) break;
    const r = reduce(deepFreeze(s), moves[pick % moves.length]);
    if ('error' in r) throw new Error(`legalMoves listed an illegal action: ${r.error}`);
    s = r.state;
    each?.(s);
  }
  return s;
}

describe('properties over random seeds and random legal actions', () => {
  it('52 unique cards, foundations ascending by suit, tableau runs descending in alternating colours', () => {
    fc.assert(
      fc.property(seedArb, modesArb, walkArb, (seed, modes, steps) => {
        checkInvariants(create({ seed, ...modes }));
        walk(seed, modes, steps, checkInvariants);
      }),
      { numRuns: 300 },
    );
  });

  it('every action legalMoves lists is accepted, and every accepted action is listed', () => {
    const candidates = (): SolitaireAction[] => {
      const out: SolitaireAction[] = [{ type: 'draw' }, { type: 'recycle' }];
      for (const c of TABLEAU_IDS) out.push({ type: 'flip', column: c });
      for (const from of PILE_IDS) for (const to of PILE_IDS) for (let count = 1; count <= 13; count++) out.push({ type: 'move', from, to, count });
      return out;
    };
    const all = candidates();
    const norm = (a: SolitaireAction) => JSON.stringify(a.type === 'move' ? { ...a, count: a.count ?? 1 } : a);
    fc.assert(
      fc.property(seedArb, modesArb, fc.array(fc.nat(), { maxLength: 80 }), (seed, modes, steps) => {
        const s = walk(seed, modes, steps);
        const listed = new Set(legalMoves(s).map(norm));
        const accepted = new Set(all.filter((a) => !('error' in reduce(s, a))).map(norm));
        expect([...listed].sort()).toEqual([...accepted].sort());
      }),
      { numRuns: 60 },
    );
  });

  it('an illegal action is refused and leaves the state deep-equal and unmodified', () => {
    const actionArb: fc.Arbitrary<SolitaireAction> = fc.oneof(
      fc.constant({ type: 'draw' } as const),
      fc.constant({ type: 'recycle' } as const),
      fc.record({ type: fc.constant('flip' as const), column: fc.constantFrom(...TABLEAU_IDS) }),
      fc.record({
        type: fc.constant('move' as const),
        from: fc.constantFrom(...PILE_IDS),
        to: fc.constantFrom(...PILE_IDS),
        count: fc.integer({ min: -1, max: 14 }),
      }),
    );
    fc.assert(
      fc.property(seedArb, modesArb, walkArb, fc.array(actionArb, { minLength: 1, maxLength: 20 }), (seed, modes, steps, actions) => {
        const s = deepFreeze(walk(seed, modes, steps));
        const before = clone(s);
        for (const a of actions) {
          const r = reduce(s, a);
          if ('error' in r) {
            expect(typeof r.error).toBe('string');
          } else {
            checkInvariants(r.state);
          }
          expect(s).toEqual(before);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('pass count never exceeds the mode limit', () => {
    fc.assert(
      fc.property(seedArb, walkArb, (seed, steps) => {
        walk(seed, { drawMode: 1, scoring: 'vegas' }, steps, (s) => expect(s.pass).toBe(1));
        walk(seed, { drawMode: 3, scoring: 'vegas' }, steps, (s) => expect(s.pass).toBeLessThanOrEqual(3));
      }),
      { numRuns: 100 },
    );
  });
});
