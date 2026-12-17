/**
 * The input core (#85, spec §5.1): one model every source feeds (keyboard,
 * touch, gamepad) and the legacy hero reads once per simulation tick.
 *
 * - Held actions are kept per source and unioned, so letting go on one source
 *   never releases the same action held on another.
 * - Opposite directions resolve to neutral (owner default): left + right is
 *   neither, up + down is neither.
 * - A short tap (pressed and released between two ticks) is latched for one
 *   tick, so the hero sees it.
 * - Edge actions (info, continue, pause) are latched until consumed.
 * - `clear` drops everything (pause, blur, pagehide, exit, orientation); while
 *   suspended nothing is recorded, so nothing replays after resume.
 *
 * Framework-free: no React, no DOM at module scope, no other game.
 */
import type { AdventureAction, EdgeAction, HeldAction, InputReader } from '../runtime/host';

export const HELD_ACTIONS: readonly HeldAction[] = ['left', 'right', 'up', 'down', 'action'];
export const EDGE_ACTIONS: readonly EdgeAction[] = ['info', 'continue', 'pause'];
const HELD = new Set<string>(HELD_ACTIONS);
const EDGE = new Set<string>(EDGE_ACTIONS);
export const isHeldAction = (a: string): a is HeldAction => HELD.has(a);
export const isEdgeAction = (a: string): a is EdgeAction => EDGE.has(a);

/** What the simulation sees in one tick. */
export interface InputFrame {
  readonly held: ReadonlySet<HeldAction>;
  /** Held actions that went down this tick, and edges pressed since the last tick. */
  readonly pressed: ReadonlySet<AdventureAction>;
  readonly released: ReadonlySet<HeldAction>;
}

export type ClearReason = 'pause' | 'blur' | 'pagehide' | 'exit' | 'orientation' | 'disconnect' | 'pointercancel' | 'reset';

export interface InputCore extends InputReader {
  /** A source pressed an action (a held action goes down, an edge is latched). */
  press(source: string, action: AdventureAction): void;
  /** A source let go of a held action. */
  release(source: string, action: HeldAction): void;
  /** Everything one source holds is released (a controller disconnected, a pointer was cancelled). */
  releaseSource(source: string): void;
  /** Drop every held action, latched tap and edge. */
  clear(reason: ClearReason): void;
  /** Clear, and ignore every press until `resume`. */
  suspend(reason: ClearReason): void;
  resume(): void;
  readonly suspended: boolean;
  /** Advance to the next tick: compute and return its frame. */
  beginTick(): InputFrame;
  /** The current tick's frame. */
  frame(): InputFrame;
  /** Listeners for edges as they are pressed (the view opens its pause menu). */
  onEdge(listener: (action: EdgeAction) => void): () => void;
}

const EMPTY: InputFrame = Object.freeze({ held: new Set<HeldAction>(), pressed: new Set<AdventureAction>(), released: new Set<HeldAction>() });

const OPPOSITES: ReadonlyArray<readonly [HeldAction, HeldAction]> = [
  ['left', 'right'],
  ['up', 'down'],
];

/** The held set the hero sees: opposite directions cancel to neutral. */
export function resolveOpposites(held: ReadonlySet<HeldAction>): Set<HeldAction> {
  const out = new Set(held);
  for (const [a, b] of OPPOSITES) {
    if (out.has(a) && out.has(b)) {
      out.delete(a);
      out.delete(b);
    }
  }
  return out;
}

export function createInputCore(): InputCore {
  const sources = new Map<string, Set<HeldAction>>();
  /** Held actions pressed since the last tick (to latch a short tap). */
  const pressedSinceTick = new Set<HeldAction>();
  /** Short taps: pressed and fully released before the hero saw them. */
  const latched = new Set<HeldAction>();
  /** Edges pressed since the last tick (for `frame().pressed`). */
  const edgesSinceTick = new Set<EdgeAction>();
  /** Edges waiting to be consumed. */
  const edges = new Set<EdgeAction>();
  const edgeListeners = new Set<(action: EdgeAction) => void>();
  let current: InputFrame = EMPTY;
  let suspended = false;

  const union = (): Set<HeldAction> => {
    const all = new Set<HeldAction>();
    for (const set of sources.values()) for (const a of set) all.add(a);
    return all;
  };

  const clearAll = () => {
    sources.clear();
    pressedSinceTick.clear();
    latched.clear();
    edgesSinceTick.clear();
    edges.clear();
    current = EMPTY;
  };

  return {
    get suspended() {
      return suspended;
    },
    press(source, action) {
      if (suspended) return;
      if (isEdgeAction(action)) {
        edges.add(action);
        edgesSinceTick.add(action);
        for (const listener of [...edgeListeners]) listener(action);
        return;
      }
      if (!isHeldAction(action)) return;
      let set = sources.get(source);
      if (!set) sources.set(source, (set = new Set()));
      if (set.has(action)) return; // key repeat is not a new press
      set.add(action);
      pressedSinceTick.add(action);
    },
    release(source, action) {
      const set = sources.get(source);
      if (!set?.delete(action)) return;
      if (set.size === 0) sources.delete(source);
      if (pressedSinceTick.has(action) && !current.held.has(action) && !union().has(action)) latched.add(action);
    },
    releaseSource(source) {
      sources.delete(source);
    },
    clear() {
      clearAll();
    },
    suspend() {
      clearAll();
      suspended = true;
    },
    resume() {
      clearAll();
      suspended = false;
    },
    beginTick() {
      const raw = union();
      for (const a of latched) raw.add(a);
      const held = resolveOpposites(raw);
      const previous = current.held;
      const pressed = new Set<AdventureAction>([...held].filter((a) => !previous.has(a)));
      for (const e of edgesSinceTick) pressed.add(e);
      const released = new Set<HeldAction>([...previous].filter((a) => !held.has(a)));
      current = { held, pressed, released };
      latched.clear();
      pressedSinceTick.clear();
      edgesSinceTick.clear();
      return current;
    },
    frame: () => current,
    held: (action) => current.held.has(action),
    consume: (action) => edges.delete(action),
    onEdge(listener) {
      edgeListeners.add(listener);
      return () => edgeListeners.delete(listener);
    },
  };
}
