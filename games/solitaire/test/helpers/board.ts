/**
 * Hint fixtures as compact text, one pile per line (`QD` face up, `qd` face down,
 * bottom card first); piles not named are empty:
 *
 *   stock: 2c 3d
 *   waste: AS
 *   F0: AH 2H
 *   T0: 5c 7H
 *   mode: draw3 vegas pass2
 */
import type { SolitaireState } from '../../src/engine';
import { position, type Layout } from './build';

export function board(text: string): SolitaireState {
  const foundations: [string, string, string, string] = ['', '', '', ''];
  const tableau = ['', '', '', '', '', '', ''];
  const layout: { -readonly [K in keyof Layout]: Layout[K] } = { foundations, tableau };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\w+):\s*(.*)$/.exec(line);
    if (!m) throw new Error(`bad board line: ${line}`);
    const [, key, value] = m;
    if (key === 'stock') layout.stock = value;
    else if (key === 'waste') layout.waste = value;
    else if (/^F[0-3]$/.test(key)) foundations[Number(key[1])] = value;
    else if (/^T[0-6]$/.test(key)) tableau[Number(key[1])] = value;
    else if (key === 'mode') {
      for (const word of value.split(/\s+/)) {
        if (word === 'draw1' || word === 'draw3') layout.drawMode = word === 'draw1' ? 1 : 3;
        else if (word === 'standard' || word === 'vegas' || word === 'none') layout.scoring = word;
        else if (/^pass\d+$/.test(word)) layout.pass = Number(word.slice(4));
        else throw new Error(`bad mode word: ${word}`);
      }
    } else throw new Error(`bad board key: ${key}`);
  }
  return position(layout);
}
