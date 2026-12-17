import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Hint,
  type SolitaireAction,
  type SolitaireState,
  create,
  isPointless,
  isWon,
  legalMoves,
  noUsefulMoves,
  rankHints,
  reduce,
} from '../src';
import { clone, deepFreeze } from './helpers/build';

const seedArb = fc.integer({ min: 0, max: 0xffffffff });
const modesArb = fc.record({
  drawMode: fc.constantFrom(1 as const, 3 as const),
  scoring: fc.constantFrom('standard' as const, 'vegas' as const, 'none' as const),
});
const walkArb = fc.array(fc.nat(), { minLength: 0, maxLength: 150 });
const TIERS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8'];

/** Visit every state of a random legal walk, with the action that led to it. */
function walk(seed: number, modes: { drawMode: 1 | 3; scoring: 'standard' | 'vegas' | 'none' }, steps: number[], each: (s: SolitaireState, previous?: SolitaireAction) => void) {
  let s = create({ seed, ...modes });
  let previous: SolitaireAction | undefined;
  each(s);
  for (const pick of steps) {
    const moves = legalMoves(s);
    if (moves.length === 0) break;
    previous = moves[pick % moves.length];
    const r = reduce(s, previous);
    if ('error' in r) throw new Error(r.error);
    s = r.state;
    each(s, previous);
  }
}

function sourceKind(h: Hint): string {
  return h.action.type === 'move' ? (h.action.from === 'waste' ? 'waste' : 'tableau') : 'stock';
}

describe('hint properties over random seeds and random legal walks', () => {
  it('every hint is legal and not pointless; hints never change the state; same input, same list', () => {
    fc.assert(
      fc.property(seedArb, modesArb, walkArb, (seed, modes, steps) => {
        walk(seed, modes, steps, (state, previous) => {
          const s = deepFreeze(state);
          const before = clone(s);
          const hints = rankHints(s, { previous });
          for (const h of hints) {
            expect(reduce(s, h.action)).not.toHaveProperty('error');
            expect(isPointless(s, h.action, previous)).toBe(false);
            expect(h.text.length).toBeGreaterThan(0);
            expect(h.text).not.toContain('\n');
          }
          expect(rankHints(s, { previous })).toEqual(hints);
          expect(s).toEqual(before);
          // Tiers never go back up the list.
          const tiers = hints.map((h) => TIERS.indexOf(h.rank));
          expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
          // An empty list means exactly "no more useful moves" (or a won game).
          expect(hints.length === 0).toBe(noUsefulMoves(s, { previous }) || isWon(s));
          expect(s).toEqual(before);
        });
      }),
      { numRuns: 150 },
    );
  });

  it('inside a tier, sources share a kind and destinations share a kind, so those tie-breaks never decide alone', () => {
    // The record's tie-breaks "waste before tableau" and "foundation before tableau" are
    // already decided by the tiers (H3/H7 are the waste tiers; H1/H4 the foundation ones).
    fc.assert(
      fc.property(seedArb, modesArb, walkArb, (seed, modes, steps) => {
        walk(seed, modes, steps, (s, previous) => {
          const byTier = new Map<string, Hint[]>();
          for (const h of rankHints(s, { previous })) byTier.set(h.rank, [...(byTier.get(h.rank) ?? []), h]);
          for (const list of byTier.values()) {
            expect(new Set(list.map(sourceKind)).size).toBe(1);
            expect(new Set(list.map((h) => h.target.pile[0])).size).toBe(1);
          }
        });
      }),
      { numRuns: 80 },
    );
  });
});
