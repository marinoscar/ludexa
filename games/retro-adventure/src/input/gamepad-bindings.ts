/**
 * Gamepad bindings (#89, spec §5.2, §5.5): which button of a standard-mapping
 * controller sends which action, the player's remapping, and the stick's dead
 * zone. Framework-free; stored per profile as `gamepad.bindings` and
 * `gamepad.deadZone`.
 *
 * - Defaults: D-pad to move (and the left stick, read separately), South to
 *   jump, East to act (Right shoulder too), West for the time, Start to pause.
 * - Continue is not bound on its own: the buttons that jump also continue
 *   (South "contextual", as the spec puts it), so a remap of Jump moves both.
 * - One button sends one action: assigning it moves it from another action.
 * - The Home button (16) is the system's and is never bound.
 */
import type { HeldAction } from '../runtime/host';

/** The actions a controller button can be bound to (continue follows `up`). */
export type PadAction = HeldAction | 'info' | 'pause';
export const PAD_ACTIONS: readonly PadAction[] = ['left', 'right', 'up', 'down', 'action', 'info', 'pause'];
export type PadBindings = Readonly<Record<PadAction, readonly number[]>>;

export const PAD_ACTION_LABELS: Readonly<Record<PadAction, string>> = {
  left: 'Move left',
  right: 'Move right',
  up: 'Jump, climb, continue',
  down: 'Crouch, climb down',
  action: 'Action (grab, strike, careful step)',
  info: 'Show time',
  pause: 'Pause',
};

/** The W3C standard mapping's buttons, named for both common layouts. */
export const BUTTON_LABELS: Readonly<Record<number, string>> = {
  0: 'A / Cross',
  1: 'B / Circle',
  2: 'X / Square',
  3: 'Y / Triangle',
  4: 'LB / L1',
  5: 'RB / R1',
  6: 'LT / L2',
  7: 'RT / R2',
  8: 'Back / Share',
  9: 'Start / Options',
  10: 'Left stick press',
  11: 'Right stick press',
  12: 'D-pad up',
  13: 'D-pad down',
  14: 'D-pad left',
  15: 'D-pad right',
  16: 'Home',
};
export const HOME_BUTTON = 16;
export const BUTTON_COUNT = 17;
export const buttonLabel = (index: number): string => BUTTON_LABELS[index] ?? `Button ${index + 1}`;

export const DEFAULT_PAD_BINDINGS: PadBindings = Object.freeze({
  left: [14],
  right: [15],
  up: [0, 12],
  down: [13],
  action: [1, 5],
  info: [2],
  pause: [9],
});

export const PAD_BINDINGS_SETTING = 'gamepad.bindings';
export const PAD_DEAD_ZONE_SETTING = 'gamepad.deadZone';
export const DEFAULT_DEAD_ZONE = 0.5;
export const MIN_DEAD_ZONE = 0.15;
export const MAX_DEAD_ZONE = 0.9;
/** A direction lets go only below the dead zone minus this, so a stick resting on the edge does not chatter. */
export const HYSTERESIS = 0.1;

export const isBindableButton = (index: number): boolean => Number.isInteger(index) && index >= 0 && index < BUTTON_COUNT && index !== HOME_BUTTON;

export type AssignResult =
  | { readonly ok: true; readonly bindings: PadBindings; readonly movedFrom: PadAction | null }
  | { readonly ok: false; readonly reason: 'reserved' | 'invalid' };

/** Adds `index` to `action`, taking it off any other action. */
export function assignButton(bindings: PadBindings, action: PadAction, index: number): AssignResult {
  if (!PAD_ACTIONS.includes(action)) return { ok: false, reason: 'invalid' };
  if (index === HOME_BUTTON) return { ok: false, reason: 'reserved' };
  if (!isBindableButton(index)) return { ok: false, reason: 'invalid' };
  let movedFrom: PadAction | null = null;
  const next = {} as Record<PadAction, readonly number[]>;
  for (const a of PAD_ACTIONS) {
    const list = bindings[a].filter((b) => b !== index);
    if (a !== action && list.length !== bindings[a].length) movedFrom = a;
    next[a] = list;
  }
  next[action] = [...next[action], index];
  return { ok: true, bindings: next, movedFrom };
}

/** Sets `action` to exactly one button (the editor's "change"), moving it from any other action. */
export function replaceButton(bindings: PadBindings, action: PadAction, index: number): AssignResult {
  const cleared = { ...bindings, [action]: [] } as PadBindings;
  return assignButton(cleared, action, index);
}

export const unboundPadActions = (bindings: PadBindings): PadAction[] => PAD_ACTIONS.filter((a) => bindings[a].length === 0);

/** A stored value back to bindings; anything malformed gives the defaults (never a half-valid map). */
export function parsePadBindings(value: unknown): PadBindings {
  if (!value || typeof value !== 'object') return DEFAULT_PAD_BINDINGS;
  const raw = value as Record<string, unknown>;
  const seen = new Set<number>();
  const out = {} as Record<PadAction, readonly number[]>;
  for (const a of PAD_ACTIONS) {
    const list = raw[a];
    if (!Array.isArray(list) || list.length > 4) return DEFAULT_PAD_BINDINGS;
    for (const b of list) {
      if (typeof b !== 'number' || !isBindableButton(b) || seen.has(b)) return DEFAULT_PAD_BINDINGS;
      seen.add(b);
    }
    out[a] = list as number[];
  }
  return out;
}

export const serializePadBindings = (bindings: PadBindings): Record<PadAction, number[]> =>
  Object.fromEntries(PAD_ACTIONS.map((a) => [a, [...bindings[a]]])) as Record<PadAction, number[]>;

export const samePadBindings = (a: PadBindings, b: PadBindings): boolean => PAD_ACTIONS.every((x) => a[x].length === b[x].length && a[x].every((v, i) => v === b[x][i]));

export function parseDeadZone(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_DEAD_ZONE;
  return Math.min(MAX_DEAD_ZONE, Math.max(MIN_DEAD_ZONE, Math.round(value * 100) / 100));
}

/** The action each bound button sends. */
export function actionsByButton(bindings: PadBindings): ReadonlyMap<number, PadAction> {
  const map = new Map<number, PadAction>();
  for (const a of PAD_ACTIONS) for (const b of bindings[a]) map.set(b, a);
  return map;
}
