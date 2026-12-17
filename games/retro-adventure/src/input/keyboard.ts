/**
 * The keyboard source (#86, spec §5.2): feeds the input core from the player's
 * bindings, under the source id `keyboard`.
 *
 * Scope:
 * - It listens on the game surface only (a focusable element), so keys typed
 *   anywhere else on the page (a text field, a settings form, another game)
 *   never reach the hero.
 * - It acts only while `active()` says the game is playing (not loading, not
 *   paused, not finished).
 * - A key with Ctrl, Alt or Meta is never taken: browser and system shortcuts
 *   stay theirs. Tab is never bound, so it keeps moving focus.
 * - An event from an editable element inside the surface is ignored.
 * - A key that is not bound passes through untouched; a bound key is
 *   `preventDefault`ed (Space and the arrows would otherwise scroll the page).
 * - Two keys on one action (both Shifts, an arrow and its W A S D letter) hold
 *   it until the last of them is let go.
 * - Letting go always releases (also after a pause), and the surface losing
 *   focus releases everything this source holds.
 */
import type { AdventureAction, HeldAction } from '../runtime/host';
import { actionsByCode, type KeyBindings } from './bindings';
import { isHeldAction, type InputCore } from './core';

export const KEYBOARD_SOURCE = 'keyboard';

export interface KeyboardOptions {
  readonly surface: Pick<HTMLElement, 'addEventListener' | 'removeEventListener'>;
  readonly core: InputCore;
  /** Read on every key, so a remap applies at once. */
  readonly bindings: () => KeyBindings;
  /** True while the game is playing. */
  readonly active: () => boolean;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as (HTMLElement & { isContentEditable?: boolean }) | null;
  if (!el || typeof el !== 'object' || !('tagName' in el)) return false;
  const tag = String(el.tagName).toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

export function attachKeyboard({ surface, core, bindings, active }: KeyboardOptions): () => void {
  let cache: { from: KeyBindings; map: ReadonlyMap<string, AdventureAction> } | null = null;
  const lookup = (code: string): AdventureAction | undefined => {
    const current = bindings();
    if (cache?.from !== current) cache = { from: current, map: actionsByCode(current) };
    return cache.map.get(code);
  };
  const downCodes = new Map<HeldAction, Set<string>>();
  const down = (event: Event) => {
    const e = event as KeyboardEvent;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (isEditableTarget(e.target)) return;
    const action = lookup(e.code);
    if (!action || !active()) return;
    e.preventDefault();
    if (isHeldAction(action)) {
      let codes = downCodes.get(action);
      if (!codes) downCodes.set(action, (codes = new Set()));
      codes.add(e.code);
      core.press(KEYBOARD_SOURCE, action);
    } else if (!e.repeat) core.press(KEYBOARD_SOURCE, action);
  };
  const up = (event: Event) => {
    const code = (event as KeyboardEvent).code;
    // A key let go after a remap is found by the code it went down with.
    for (const [action, codes] of downCodes) {
      if (!codes.delete(code)) continue;
      if (codes.size === 0) {
        downCodes.delete(action);
        core.release(KEYBOARD_SOURCE, action);
      }
      return;
    }
    const action = lookup(code);
    if (action && isHeldAction(action)) core.release(KEYBOARD_SOURCE, action);
  };
  const leave = () => {
    downCodes.clear();
    core.releaseSource(KEYBOARD_SOURCE);
  };
  surface.addEventListener('keydown', down);
  surface.addEventListener('keyup', up);
  surface.addEventListener('blur', leave);
  return () => {
    surface.removeEventListener('keydown', down);
    surface.removeEventListener('keyup', up);
    surface.removeEventListener('blur', leave);
    leave();
  };
}
