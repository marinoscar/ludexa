/**
 * A first keyboard source for the input core (#82, #85): the classic keys,
 * nothing remapped. The full keyboard (#86) replaces it. Listens on the given
 * target only, never takes a key with a modifier (browser shortcuts stay the
 * browser's) and feeds the core under the source id `keyboard`.
 */
import type { AdventureAction } from '../runtime/host';
import { isHeldAction, type InputCore } from './core';

const KEYS: Readonly<Record<string, AdventureAction>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ShiftLeft: 'action',
  ShiftRight: 'action',
  Escape: 'pause',
  Space: 'info',
  Enter: 'continue',
};

export function attachBasicKeyboard(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, core: InputCore): () => void {
  const down = (event: Event) => {
    const e = event as KeyboardEvent;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const action = KEYS[e.code];
    if (!action) return;
    e.preventDefault();
    if (isHeldAction(action) || !e.repeat) core.press('keyboard', action);
  };
  const up = (event: Event) => {
    const action = KEYS[(event as KeyboardEvent).code];
    if (action && isHeldAction(action)) core.release('keyboard', action);
  };
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  return () => {
    target.removeEventListener('keydown', down);
    target.removeEventListener('keyup', up);
    core.releaseSource('keyboard');
  };
}
