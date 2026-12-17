/** Search seeds for a winning draw-1 Standard game and print the fixture JSON. */
import { create } from '../../src/engine';
import { solve } from './solver';

// A Node script; the package's lib has no DOM or Node types.
declare const console: { log(...args: unknown[]): void; error(...args: unknown[]): void };

for (let seed = 1; seed < 200; seed++) {
  const moves = solve(create({ seed, drawMode: 1, scoring: 'standard' }));
  if (moves) {
    console.log(JSON.stringify({ seed, drawMode: 1, scoring: 'standard', actions: moves }));
    break;
  }
  console.error(`seed ${seed}: not found`);
}
