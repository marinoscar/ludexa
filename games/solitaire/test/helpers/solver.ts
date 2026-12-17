/**
 * A small depth-first solver, for tests only. It found the scripted winning game in
 * `test/fixtures/winning-game.json`; the test replays that fixture and never searches.
 * Regenerate with `npx tsx games/solitaire/test/helpers/find-win.ts`.
 */
import { legalMoves, reduce, type SolitaireAction, type SolitaireState } from '../../src/engine';

function key(s: SolitaireState): string {
  const pile = (p: readonly { suit: string; rank: number; faceUp: boolean }[]) =>
    p.map((c) => `${c.rank}${c.suit}${c.faceUp ? '' : '_'}`).join(',');
  return [pile(s.stock), pile(s.waste), ...s.foundations.map(pile), ...s.tableau.map(pile)].join('|');
}

function priority(s: SolitaireState, a: SolitaireAction): number {
  if (a.type === 'flip') return 0;
  if (a.type === 'move') {
    if (a.to.startsWith('F')) return 1;
    if (a.from.startsWith('F')) return 99; // never useful here
    if (a.from.startsWith('T')) {
      const col = s.tableau[Number(a.from.slice(1))];
      const under = col[col.length - (a.count ?? 1) - 1];
      if (under && !under.faceUp) return 2; // reveals a card
      if (!under) return col[0].rank === 13 ? 99 : 4; // empties a column
      return 99; // shuffles a run between columns: pointless
    }
    return 3; // waste to tableau
  }
  return 5; // draw, recycle
}

/** Returns a winning action list, or null when none was found within `maxNodes`. */
export function solve(start: SolitaireState, maxNodes = 200_000): SolitaireAction[] | null {
  const seen = new Set<string>();
  const path: SolitaireAction[] = [];
  let nodes = 0;
  const dfs = (s: SolitaireState): boolean => {
    if (s.foundations.every((f) => f.length === 13)) return true;
    if (++nodes > maxNodes || path.length > 600) return false;
    const k = key(s);
    if (seen.has(k)) return false;
    seen.add(k);
    const moves = legalMoves(s)
      .map((a) => ({ a, p: priority(s, a) }))
      .filter((m) => m.p < 99)
      .sort((x, y) => x.p - y.p);
    for (const { a } of moves) {
      const r = reduce(s, a);
      if ('error' in r) continue;
      path.push(a);
      if (dfs(r.state)) return true;
      path.pop();
      if (nodes > maxNodes) return false;
    }
    return false;
  };
  return dfs(start) ? [...path] : null;
}
