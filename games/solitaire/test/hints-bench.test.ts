/**
 * Hint timing on this machine: 200 random mid-game positions (random seed, modes and a
 * random legal walk of 20 to 120 actions). The record of the run is in the README
 * ("Hints", "Performance"); the mid-range phone figure is measured again on the APK.
 */
import { describe, expect, it } from 'vitest';
import { type SolitaireState, create, legalMoves, mulberry32, noUsefulMoves, rankHints, reduce } from '../src';

declare const console: { log(...args: unknown[]): void };

function positions(n: number): SolitaireState[] {
  const rand = mulberry32(21);
  const out: SolitaireState[] = [];
  for (let i = 0; i < n; i++) {
    const seed = Math.floor(rand() * 0x100000000);
    let s = create({ seed, drawMode: rand() < 0.5 ? 1 : 3, scoring: rand() < 0.5 ? 'standard' : 'vegas' });
    const steps = 20 + Math.floor(rand() * 101);
    for (let k = 0; k < steps; k++) {
      const moves = legalMoves(s);
      if (moves.length === 0) break;
      const r = reduce(s, moves[Math.floor(rand() * moves.length)]);
      if ('error' in r) throw new Error(r.error);
      s = r.state;
    }
    out.push(s);
  }
  return out;
}

describe('hint performance', () => {
  it('200 mid-game positions: median under 5 ms, max under 50 ms', () => {
    const all = positions(200);
    for (const s of all.slice(0, 20)) rankHints(s); // warm up the JIT
    const times = all.map((s) => {
      const t0 = performance.now();
      rankHints(s);
      noUsefulMoves(s);
      return performance.now() - t0;
    });
    const sorted = [...times].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const max = sorted[sorted.length - 1];
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    console.log(`hints: median ${median.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms, max ${max.toFixed(3)} ms over ${times.length} positions`);
    expect(median).toBeLessThan(5);
    expect(max).toBeLessThan(50);
  });
});
