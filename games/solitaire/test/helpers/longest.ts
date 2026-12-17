/**
 * The acceptance criterion's position (#22): a 13-card run, King of spades down to Ace
 * of spades, under six face-down cards in column 7, with all 52 cards placed legally
 * (`validate` accepts it). Compact text: `QD` face up, `qd` face down, bottom first.
 */
import type { SolitaireState } from '../../src/engine';
import { board } from './board';

export const LONGEST_COLUMN = `
  T0: KC
  T1: ad QD
  T2: 2d 3d JH
  T3: 4d 5d 6d 10C
  T4: 7d 8d 9d 10d 9H
  T5: jd kd ac 8c 9c 8S
  T6: 2c 3c 4c 5c 6c 7c KS QH JS 10H 9S 8H 7S 6H 5S 4H 3S 2H AS
  stock: jc qc ah 3h 5h 7h kh 2s 4s 6s 10s qs
`;

export function longestColumn(): SolitaireState {
  return board(LONGEST_COLUMN);
}
