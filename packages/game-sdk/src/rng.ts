/**
 * Seeded deterministic random numbers.
 *
 * Algorithm: **mulberry32** (32-bit state, period 2^32). It uses only 32-bit
 * integer arithmetic (`Math.imul`, shifts), so the same seed gives the same
 * sequence on every JavaScript engine and platform. Not cryptographic: it is for
 * dealing cards and drawing balls reproducibly, never for secrets.
 *
 * `shuffle` is Fisher–Yates (Durstenfeld), walking from the last index down and
 * swapping index `i` with `int(i + 1)`.
 */
export interface Rng {
  /** A float in [0, 1). */
  next(): number;
  /** An unsigned 32-bit integer. */
  nextUint32(): number;
  /** An integer in [0, maxExclusive). `maxExclusive` is an integer in [1, 2^32]. */
  int(maxExclusive: number): number;
  /** A shuffled copy of `items` (the input is not changed). */
  shuffle<T>(items: readonly T[]): T[];
  /** The internal state: `createRng(rng.state())` continues the same sequence. */
  state(): number;
}

const UINT32 = 0x1_0000_0000;

/** A mulberry32 generator. `seed` is truncated to an unsigned 32-bit integer. */
export function createRng(seed: number): Rng {
  if (!Number.isFinite(seed)) throw new RangeError('The seed must be a finite number');
  let a = seed >>> 0;
  const nextUint32 = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const next = (): number => nextUint32() / UINT32;
  const int = (maxExclusive: number): number => {
    if (!Number.isInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > UINT32) {
      throw new RangeError('maxExclusive must be an integer in [1, 2^32]');
    }
    return Math.floor(next() * maxExclusive);
  };
  return {
    next,
    nextUint32,
    int,
    shuffle<T>(items: readonly T[]): T[] {
      const out = items.slice();
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = int(i + 1);
        const tmp = out[i] as T;
        out[i] = out[j] as T;
        out[j] = tmp;
      }
      return out;
    },
    state: () => a,
  };
}

/** A 32-bit seed from text (FNV-1a), for a daily or shared challenge seed. */
export function seedFromString(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A fresh random 32-bit seed from `crypto.getRandomValues` (works offline). */
export function randomSeed(): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0] as number;
}
