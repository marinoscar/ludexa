/**
 * A first keyboard reader for the game view (#82): the classic keys, nothing
 * remapped. The shared input layer (#85) and the full keyboard (#86) replace
 * it. Listens on the given target only, never prevents a browser shortcut
 * that has a modifier, and clears everything held on blur.
 */
import type { EdgeAction, HeldAction, InputReader } from '../runtime/host';

const HELD: Readonly<Record<string, HeldAction>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ShiftLeft: 'action',
  ShiftRight: 'action',
};
const EDGE: Readonly<Record<string, EdgeAction>> = { Escape: 'pause', Space: 'info', Enter: 'continue' };

export interface BasicKeyboard extends InputReader {
  dispose(): void;
}

export function basicKeyboard(target: Window, onEdge?: (action: EdgeAction) => void): BasicKeyboard {
  const held = new Set<HeldAction>();
  const edges = new Set<EdgeAction>();
  const down = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const h = HELD[e.code];
    const edge = EDGE[e.code];
    if (h) held.add(h);
    else if (edge && !e.repeat) {
      edges.add(edge);
      onEdge?.(edge);
    } else return;
    e.preventDefault();
  };
  const up = (e: KeyboardEvent) => {
    const h = HELD[e.code];
    if (h) held.delete(h);
  };
  const clear = () => {
    held.clear();
    edges.clear();
  };
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  target.addEventListener('blur', clear);
  return {
    held: (a) => held.has(a),
    consume: (a) => edges.delete(a),
    dispose() {
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
      target.removeEventListener('blur', clear);
      clear();
    },
  };
}
