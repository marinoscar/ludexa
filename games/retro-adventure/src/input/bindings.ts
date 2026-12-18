/**
 * Keyboard bindings (#86, spec §5.2): which physical keys (`KeyboardEvent.code`,
 * so a binding follows the key's place, not its letter) drive each action.
 *
 * - Classic defaults: the arrows, either Shift for the action, Space for the
 *   time left, Enter to continue, Escape to pause.
 * - An optional W A S D set adds the letters as second keys for the four
 *   directions. The original game's restart and skip-level commands were
 *   Ctrl+letter; a key with Ctrl, Alt or Meta is never captured, so no letter
 *   here can trigger one (and the hosted runtime has those commands removed).
 * - Each action holds at most two keys. A key belongs to one action only:
 *   binding it elsewhere moves it, and the caller shows the conflict.
 * - Pause is always Escape and is not remapped, so a player can never lock
 *   themselves out of the pause menu. Tab, function keys, modifiers and system
 *   keys are never bound: Tab keeps moving focus, browser shortcuts stay the
 *   browser's.
 * - Stored per profile under the game's settings (`keyboard.bindings`); a
 *   stored value that does not validate falls back to the classic defaults.
 *
 * Pure: no DOM, no React.
 */
import type { AdventureAction } from '../runtime/host';

export type KeyBindings = Readonly<Record<AdventureAction, readonly string[]>>;

/** The order the controls editor lists actions in. */
export const BINDABLE_ACTIONS: readonly AdventureAction[] = ['left', 'right', 'up', 'down', 'action', 'info', 'continue', 'pause'];

export const ACTION_LABELS: Readonly<Record<AdventureAction, string>> = {
  left: 'Move left',
  right: 'Move right',
  up: 'Jump or climb',
  down: 'Crouch or drop',
  action: 'Action (careful step, grab, sword)',
  info: 'Show time left',
  continue: 'Continue',
  pause: 'Pause',
};

/** Actions whose keys the player cannot change. */
export const FIXED_ACTIONS: ReadonlySet<AdventureAction> = new Set<AdventureAction>(['pause']);

export const MAX_KEYS_PER_ACTION = 2;

/** The game settings key the bindings are stored under (`game.retro-adventure.keyboard.bindings`). */
export const BINDINGS_SETTING = 'keyboard.bindings';

export const CLASSIC_BINDINGS: KeyBindings = Object.freeze({
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  action: ['ShiftLeft', 'ShiftRight'],
  info: ['Space'],
  continue: ['Enter'],
  pause: ['Escape'],
});

const WASD: Readonly<Partial<Record<AdventureAction, string>>> = { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS' };

/**
 * Keys never bound: focus movement, modifiers on their own, function keys and
 * system keys (they belong to the browser and the OS).
 */
export function isReservedCode(code: string): boolean {
  if (/^F\d{1,2}$/.test(code)) return true;
  return RESERVED.has(code);
}
const RESERVED = new Set([
  'Tab',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'PrintScreen',
  'Pause',
  'Fn',
  'FnLock',
  'BrowserBack',
  'BrowserForward',
  'BrowserRefresh',
  'BrowserHome',
  'BrowserSearch',
  'Escape',
]);

const CODE = /^[A-Za-z][A-Za-z0-9]{0,31}$/;

/** The W A S D set: the given bindings plus the letters as second keys for the directions. */
export function withWasd(bindings: KeyBindings): KeyBindings {
  let next = bindings;
  for (const [action, code] of Object.entries(WASD) as [AdventureAction, string][]) {
    if (next[action].includes(code)) continue;
    next = assignKey(next, action, Math.min(next[action].length, MAX_KEYS_PER_ACTION - 1), code).bindings;
  }
  return next;
}

/** True when every W A S D letter is bound to its direction. */
export function hasWasd(bindings: KeyBindings): boolean {
  return (Object.entries(WASD) as [AdventureAction, string][]).every(([action, code]) => bindings[action].includes(code));
}

/** The bindings without the W A S D letters (the classic keys they sat next to stay). */
export function withoutWasd(bindings: KeyBindings): KeyBindings {
  const letters = new Set(Object.values(WASD));
  const next = { ...bindings } as Record<AdventureAction, readonly string[]>;
  for (const action of BINDABLE_ACTIONS) next[action] = next[action].filter((c) => !letters.has(c));
  return Object.freeze(next);
}

/** Code to action, for the keyboard source. */
export function actionsByCode(bindings: KeyBindings): ReadonlyMap<string, AdventureAction> {
  const map = new Map<string, AdventureAction>();
  for (const action of BINDABLE_ACTIONS) for (const code of bindings[action]) map.set(code, action);
  return map;
}

/** The action a key is bound to, if any. */
export function actionForCode(bindings: KeyBindings, code: string): AdventureAction | null {
  for (const action of BINDABLE_ACTIONS) if (bindings[action].includes(code)) return action;
  return null;
}

/** Actions left with no key (the editor warns about each). */
export function unboundActions(bindings: KeyBindings): AdventureAction[] {
  return BINDABLE_ACTIONS.filter((a) => bindings[a].length === 0);
}

export type AssignResult =
  | { readonly ok: true; readonly bindings: KeyBindings; readonly movedFrom: AdventureAction | null }
  | { readonly ok: false; readonly bindings: KeyBindings; readonly reason: 'reserved' | 'fixed' | 'invalid' };

/**
 * Put `code` in `slot` (0 or 1) of `action`. If another action had the key, it
 * loses it (`movedFrom` names it, so the editor can warn). A key the action
 * already holds in its other slot moves to this slot.
 */
export function assignKey(bindings: KeyBindings, action: AdventureAction, slot: number, code: string): AssignResult {
  if (FIXED_ACTIONS.has(action)) return { ok: false, bindings, reason: 'fixed' };
  if (!CODE.test(code) || slot < 0 || slot >= MAX_KEYS_PER_ACTION || !Number.isInteger(slot)) return { ok: false, bindings, reason: 'invalid' };
  if (isReservedCode(code)) return { ok: false, bindings, reason: 'reserved' };
  const owner = actionForCode(bindings, code);
  const next = { ...bindings } as Record<AdventureAction, readonly string[]>;
  if (owner && owner !== action) next[owner] = next[owner].filter((c) => c !== code);
  const keys = next[action].filter((c) => c !== code);
  const at = Math.min(slot, keys.length);
  if (at < keys.length) keys[at] = code;
  else keys.push(code);
  next[action] = keys.slice(0, MAX_KEYS_PER_ACTION);
  return { ok: true, bindings: Object.freeze(next), movedFrom: owner && owner !== action ? owner : null };
}

/** Remove the key in `slot` of `action`. */
export function clearKey(bindings: KeyBindings, action: AdventureAction, slot: number): KeyBindings {
  if (FIXED_ACTIONS.has(action)) return bindings;
  const next = { ...bindings } as Record<AdventureAction, readonly string[]>;
  next[action] = next[action].filter((_, i) => i !== slot);
  return Object.freeze(next);
}

/**
 * Read stored bindings. Anything that does not validate (not an object, an
 * unknown code, a reserved key, a key on two actions, too many keys, a pause
 * key that is not Escape) gives the classic defaults: a bad value never leaves
 * the player without controls. Missing actions take their classic keys.
 */
export function parseBindings(value: unknown): KeyBindings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return CLASSIC_BINDINGS;
  const raw = value as Record<string, unknown>;
  const seen = new Set<string>();
  const next = {} as Record<AdventureAction, readonly string[]>;
  for (const action of BINDABLE_ACTIONS) {
    const keys = raw[action] === undefined ? CLASSIC_BINDINGS[action] : raw[action];
    if (!Array.isArray(keys) || keys.length > MAX_KEYS_PER_ACTION) return CLASSIC_BINDINGS;
    for (const code of keys) {
      if (typeof code !== 'string' || !CODE.test(code) || seen.has(code)) return CLASSIC_BINDINGS;
      if (action === 'pause' ? code !== 'Escape' : isReservedCode(code)) return CLASSIC_BINDINGS;
      seen.add(code);
    }
    next[action] = Object.freeze([...(keys as string[])]);
  }
  if (next.pause.length !== 1) return CLASSIC_BINDINGS;
  return Object.freeze(next);
}

/** The stored form (plain arrays, so a settings port can serialise it). */
export function serializeBindings(bindings: KeyBindings): Record<AdventureAction, string[]> {
  const out = {} as Record<AdventureAction, string[]>;
  for (const action of BINDABLE_ACTIONS) out[action] = [...bindings[action]];
  return out;
}

export function sameBindings(a: KeyBindings, b: KeyBindings): boolean {
  return BINDABLE_ACTIONS.every((x) => a[x].length === b[x].length && a[x].every((c, i) => b[x][i] === c));
}
