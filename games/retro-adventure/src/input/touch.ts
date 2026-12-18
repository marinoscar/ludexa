/**
 * Touch input, the framework-free part (#87, spec §5.3): pointer ownership and
 * the D-pad's zones.
 *
 * Every contact is its own source in the input core (`touch:<pointerId>`), so
 * the core's union does the rest: releasing one finger never releases an
 * action another finger (or the keyboard, or a controller) still holds, and
 * up to any number of contacts are tracked at once.
 *
 * - `down` claims a pointer for a control and presses its actions.
 * - `move` (a drag across the D-pad) presses what the finger reached and
 *   releases what it left, for that pointer only.
 * - `up` (pointerup, pointercancel, lostpointercapture) releases everything
 *   the pointer held. Unknown pointers are ignored.
 * - `reset` forgets every pointer (pause, exit): a finger still down after
 *   resume must be lifted and pressed again, so nothing replays.
 */
import type { AdventureAction, EdgeAction, HeldAction } from '../runtime/host';
import { isEdgeAction, type InputCore } from './core';

export const TOUCH_SOURCE_PREFIX = 'touch:';
export const touchSource = (pointerId: number): string => `${TOUCH_SOURCE_PREFIX}${pointerId}`;

export interface TouchTracker {
  down(pointerId: number, actions: readonly AdventureAction[]): void;
  move(pointerId: number, actions: readonly HeldAction[]): void;
  up(pointerId: number): void;
  reset(): void;
  /** Pointers currently owned, with what each holds (the controls' held highlight). */
  active(): ReadonlyMap<number, ReadonlySet<HeldAction>>;
  /** Called after every change, for the held highlight. */
  onChange(listener: () => void): () => void;
}

/** What the tracker needs of the input core. */
export type TouchSink = Pick<InputCore, 'press' | 'release' | 'releaseSource'>;

export function createTouchTracker(core: TouchSink): TouchTracker {
  const owned = new Map<number, Set<HeldAction>>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of listeners) l();
  };
  return {
    down(pointerId, actions) {
      if (owned.has(pointerId)) this.up(pointerId);
      const held = new Set<HeldAction>();
      owned.set(pointerId, held);
      for (const action of actions) {
        if (isEdgeAction(action)) core.press(touchSource(pointerId), action as EdgeAction);
        else {
          held.add(action as HeldAction);
          core.press(touchSource(pointerId), action);
        }
      }
      changed();
    },
    move(pointerId, actions) {
      const held = owned.get(pointerId);
      if (!held) return;
      const next = new Set(actions);
      let dirty = false;
      for (const action of [...held]) {
        if (next.has(action)) continue;
        held.delete(action);
        core.release(touchSource(pointerId), action);
        dirty = true;
      }
      for (const action of next) {
        if (held.has(action)) continue;
        held.add(action);
        core.press(touchSource(pointerId), action);
        dirty = true;
      }
      if (dirty) changed();
    },
    up(pointerId) {
      if (!owned.delete(pointerId)) return;
      core.releaseSource(touchSource(pointerId));
      changed();
    },
    reset() {
      if (owned.size === 0) return;
      for (const id of owned.keys()) core.releaseSource(touchSource(id));
      owned.clear();
      changed();
    },
    active: () => owned,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The D-pad's directions at a point, relative to its box. The centre (a
 * `deadZone` fraction of the half-size) is neutral; outside it the angle picks
 * one direction, or two near a diagonal (Right + Up is a running jump's
 * chord). A point beyond the box keeps the direction it points to, so a drag
 * that overshoots does not drop the input.
 */
export function dpadDirections(x: number, y: number, box: { left: number; top: number; width: number; height: number }, deadZone = 0.22): HeldAction[] {
  const half = Math.min(box.width, box.height) / 2;
  if (half <= 0) return [];
  const dx = (x - (box.left + box.width / 2)) / half;
  const dy = (y - (box.top + box.height / 2)) / half;
  if (Math.hypot(dx, dy) < deadZone) return [];
  // 8 sectors of 45°, centred on the axes and the diagonals.
  const angle = (Math.atan2(-dy, dx) * 180) / Math.PI; // 0 = right, 90 = up
  const sector = Math.round(((angle + 360) % 360) / 45) % 8;
  const SECTORS: HeldAction[][] = [['right'], ['right', 'up'], ['up'], ['left', 'up'], ['left'], ['left', 'down'], ['down'], ['right', 'down']];
  return SECTORS[sector]!;
}
