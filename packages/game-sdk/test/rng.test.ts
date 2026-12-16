import { describe, expect, it } from 'vitest';
import { createRng, randomSeed, seedFromString } from '../src';

const first = (seed: number, n = 5) => {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => rng.nextUint32());
};

describe('createRng (mulberry32)', () => {
  it('gives the same sequence for the same seed on every platform (pinned values)', () => {
    // Pinned: if these change, every saved deal and every replay changes.
    expect(first(0)).toEqual(SNAPSHOT_0);
    expect(first(42)).toEqual(SNAPSHOT_42);
    expect(first(0xffffffff)).toEqual(SNAPSHOT_MAX);
  });

  it('differs between seeds and truncates the seed to 32 bits', () => {
    expect(first(1)).not.toEqual(first(2));
    expect(first(2 ** 32 + 7)).toEqual(first(7));
    expect(() => createRng(Number.NaN)).toThrow(RangeError);
  });

  it('next() is in [0, 1) and int() in [0, max)', () => {
    const rng = createRng(123);
    for (let i = 0; i < 2000; i += 1) {
      const f = rng.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const n = rng.int(52);
      expect(Number.isInteger(n) && n >= 0 && n < 52).toBe(true);
    }
    expect(() => rng.int(0)).toThrow(RangeError);
    expect(() => rng.int(1.5)).toThrow(RangeError);
  });

  it('shuffle is a deterministic Fisher–Yates permutation that leaves the input alone', () => {
    const deck = Array.from({ length: 52 }, (_, i) => i);
    const a = createRng(7).shuffle(deck);
    const b = createRng(7).shuffle(deck);
    expect(a).toEqual(b);
    expect(a).not.toEqual(deck);
    expect([...a].sort((x, y) => x - y)).toEqual(deck);
    expect(deck[0]).toBe(0);
    expect(createRng(7).shuffle(['a', 'b', 'c', 'd', 'e'])).toEqual(SHUFFLE_7);
  });

  it('state() resumes the same sequence', () => {
    const rng = createRng(99);
    rng.next();
    rng.next();
    const resumed = createRng(rng.state());
    expect([resumed.nextUint32(), resumed.nextUint32()]).toEqual([rng.nextUint32(), rng.nextUint32()]);
  });
});

describe('seeds', () => {
  it('seedFromString is FNV-1a and stable', () => {
    expect(seedFromString('')).toBe(0x811c9dc5);
    expect(seedFromString('a')).toBe(0xe40c292c);
    expect(seedFromString('daily-2026-12-16')).toBe(seedFromString('daily-2026-12-16'));
  });

  it('randomSeed is an unsigned 32-bit integer', () => {
    const s = randomSeed();
    expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true);
  });
});

const SNAPSHOT_0 = [1144304738, 1416247, 958946056, 627933444, 2007157716];
const SNAPSHOT_42 = [2581720956, 1925393290, 3661312704, 2876485805, 750819978];
const SNAPSHOT_MAX = [3850105811, 813802916, 3073704848, 4054706436, 3630262831];
const SHUFFLE_7 = ['d', 'b', 'c', 'e', 'a'];
