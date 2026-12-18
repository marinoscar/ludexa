/**
 * The gamepad source (#89, spec §5.5): one selected controller feeds the
 * input core under the source id `gamepad`.
 *
 * - Polled once per animation frame while the game view is shown (the Gamepad
 *   API has no button events). While the game plays, buttons and the left
 *   stick drive the hero; while it does not (paused, a menu open), the same
 *   controller moves through the menu instead and holds nothing in the game.
 * - One controller: the one already selected while it stays connected, else
 *   the first connected one (a standard mapping first). Hot-plug is found by
 *   polling, and by the `gamepadconnected`/`gamepaddisconnected` events where
 *   the browser sends them.
 * - The stick has a dead zone with hysteresis: a direction engages at the
 *   dead zone and lets go only below it minus `HYSTERESIS`.
 * - The selected controller going away releases everything it held and calls
 *   `onDisconnect` (the game view pauses).
 * - Without the Gamepad API (some Android WebViews, an old browser) the
 *   status says so and nothing polls: touch and the keyboard go on as before.
 *
 * Framework-free; the environment (`navigator.getGamepads`, animation frames,
 * window events) is passed in, so tests drive it with a fake.
 */
import type { HeldAction } from '../runtime/host';
import type { InputCore } from './core';
import { actionsByButton, HYSTERESIS, type PadAction, type PadBindings } from './gamepad-bindings';

export const GAMEPAD_SOURCE = 'gamepad';

export interface PadButtonLike {
  readonly pressed: boolean;
  readonly value: number;
}
export interface PadLike {
  readonly index: number;
  readonly id: string;
  readonly mapping: string;
  readonly connected: boolean;
  readonly buttons: readonly PadButtonLike[];
  readonly axes: readonly number[];
}

export interface GamepadEnv {
  /** `navigator.getGamepads`, bound; undefined where the API is missing. */
  readonly getGamepads: (() => ReadonlyArray<PadLike | null>) | undefined;
  readonly requestFrame: (callback: () => void) => number;
  readonly cancelFrame: (handle: number) => void;
  readonly addEventListener?: (type: string, listener: () => void) => void;
  readonly removeEventListener?: (type: string, listener: () => void) => void;
}

/** The browser's environment, or one without the API (no window, no navigator.getGamepads). */
export function browserGamepadEnv(win: (Window & typeof globalThis) | undefined = typeof window === 'undefined' ? undefined : window): GamepadEnv {
  const nav = win?.navigator as (Navigator & { getGamepads?: () => ReadonlyArray<PadLike | null> }) | undefined;
  const get = typeof nav?.getGamepads === 'function' ? () => nav.getGamepads!() : undefined;
  return {
    getGamepads: get,
    requestFrame: (cb) => (win ? win.requestAnimationFrame(() => cb()) : 0),
    cancelFrame: (h) => win?.cancelAnimationFrame(h),
    addEventListener: win ? (t, l) => win.addEventListener(t, l) : undefined,
    removeEventListener: win ? (t, l) => win.removeEventListener(t, l) : undefined,
  };
}

export interface PadStatus {
  /** The Gamepad API exists here. */
  readonly supported: boolean;
  readonly connected: boolean;
  /** The controller's own name, as the browser reports it (never sent anywhere). */
  readonly name: string | null;
  /** It uses the standard mapping (the defaults and labels fit); otherwise the buttons may differ. */
  readonly standard: boolean;
}
export const NO_PAD: PadStatus = Object.freeze({ supported: true, connected: false, name: null, standard: false });
export const PAD_UNSUPPORTED: PadStatus = Object.freeze({ supported: false, connected: false, name: null, standard: false });

/** What one poll of the selected controller reads, before it reaches the core. */
export interface PadReading {
  readonly held: ReadonlySet<HeldAction>;
  /** Buttons down now (for rising edges and the remap editor). */
  readonly buttons: ReadonlySet<number>;
  /** Stick directions engaged now (with hysteresis). */
  readonly stick: ReadonlySet<'left' | 'right' | 'up' | 'down'>;
}

const isDown = (b: PadButtonLike | undefined): boolean => Boolean(b && (b.pressed || b.value > 0.5));

/** Left-stick directions, with the dead zone and hysteresis against the last reading. */
export function stickDirections(axes: readonly number[], deadZone: number, previous: ReadonlySet<string>): Set<'left' | 'right' | 'up' | 'down'> {
  const out = new Set<'left' | 'right' | 'up' | 'down'>();
  const x = Number.isFinite(axes[0]) ? axes[0]! : 0;
  const y = Number.isFinite(axes[1]) ? axes[1]! : 0;
  const on = (dir: 'left' | 'right' | 'up' | 'down', value: number) => {
    const threshold = previous.has(dir) ? deadZone - HYSTERESIS : deadZone;
    if (value >= threshold) out.add(dir);
  };
  on('left', -x);
  on('right', x);
  on('up', -y);
  on('down', y);
  return out;
}

/** One controller snapshot to held actions, buttons down and stick directions. */
export function readPad(pad: PadLike, bindings: PadBindings, deadZone: number, previousStick: ReadonlySet<string>): PadReading {
  const byButton = actionsByButton(bindings);
  const held = new Set<HeldAction>();
  const buttons = new Set<number>();
  pad.buttons.forEach((b, i) => {
    if (!isDown(b)) return;
    buttons.add(i);
    const action = byButton.get(i);
    if (action && action !== 'info' && action !== 'pause') held.add(action);
  });
  const stick = stickDirections(pad.axes, deadZone, previousStick);
  // The stick moves and crouches (spec §5.2); jumping stays on a button, so a loose stick never jumps.
  if (stick.has('left')) held.add('left');
  if (stick.has('right')) held.add('right');
  if (stick.has('down')) held.add('down');
  return { held, buttons, stick };
}

/** The best controller to use: the selected one while connected, else a standard one, else any. */
export function selectPad(pads: ReadonlyArray<PadLike | null>, selected: number | null): PadLike | null {
  const live = pads.filter((p): p is PadLike => Boolean(p && p.connected));
  return live.find((p) => p.index === selected) ?? live.find((p) => p.mapping === 'standard') ?? live[0] ?? null;
}

export type MenuMove = 'previous' | 'next' | 'activate' | 'back';

export interface GamepadSourceOptions {
  readonly core: InputCore;
  readonly env: GamepadEnv;
  /** Read on every poll, so a remap applies at once. */
  readonly bindings: () => PadBindings;
  readonly deadZone: () => number;
  /** True while the game is playing; otherwise the controller moves through menus. */
  readonly active: () => boolean;
  /** The selected controller went away (the view pauses). */
  readonly onDisconnect?: () => void;
  readonly onStatus?: (status: PadStatus) => void;
  /** A menu move while the game is not playing. */
  readonly onMenu?: (move: MenuMove) => void;
  /** Every poll's reading (the controls test shows it). */
  readonly onReading?: (reading: PadReading, pad: PadLike) => void;
}

export interface GamepadSource {
  status(): PadStatus;
  /** One poll now (tests; the frame loop calls it too). */
  poll(): void;
  dispose(): void;
}

const MENU_BUTTONS: ReadonlyArray<readonly [number, MenuMove]> = [
  [12, 'previous'],
  [13, 'next'],
  [0, 'activate'],
  [1, 'back'],
];

export function attachGamepad(options: GamepadSourceOptions): GamepadSource {
  const { core, env } = options;
  let status: PadStatus = env.getGamepads ? NO_PAD : PAD_UNSUPPORTED;
  let selected: number | null = null;
  let held = new Set<HeldAction>();
  let lastButtons = new Set<number>();
  let lastStick = new Set<string>();
  let wasActive = false;
  let frame = 0;
  let disposed = false;

  const setStatus = (next: PadStatus) => {
    if (next.supported === status.supported && next.connected === status.connected && next.name === status.name && next.standard === status.standard) return;
    status = next;
    options.onStatus?.(status);
  };
  const releaseAll = () => {
    if (held.size > 0) core.releaseSource(GAMEPAD_SOURCE);
    held = new Set();
  };

  const poll = () => {
    if (disposed || !env.getGamepads) return;
    let pads: ReadonlyArray<PadLike | null>;
    try {
      pads = env.getGamepads() ?? [];
    } catch {
      pads = []; // a browser that refuses (a permissions policy): as if none is connected
    }
    if (selected !== null && !pads.some((p) => p && p.connected && p.index === selected)) {
      // The selected controller went away (another one may be left: it is taken on the next poll).
      selected = null;
      releaseAll();
      lastButtons = new Set();
      lastStick = new Set();
      setStatus(NO_PAD);
      options.onDisconnect?.();
      return;
    }
    const pad = selectPad(pads, selected);
    if (!pad) return;
    if (pad.index !== selected) {
      // A new controller (or another one after a disconnect): nothing it shows counts as a press yet.
      selected = pad.index;
      releaseAll();
      const first = readPad(pad, options.bindings(), options.deadZone(), new Set());
      lastButtons = new Set(first.buttons);
      lastStick = new Set(first.stick);
      wasActive = options.active();
      setStatus({ supported: true, connected: true, name: pad.id || 'Controller', standard: pad.mapping === 'standard' });
      return;
    }
    const bindings = options.bindings();
    const reading = readPad(pad, bindings, options.deadZone(), lastStick);
    const rising = (i: number) => reading.buttons.has(i) && !lastButtons.has(i);
    options.onReading?.(reading, pad);
    const active = options.active();
    if (active) {
      if (!wasActive) {
        // Coming back from a menu: a button still down from it is not a new press.
        for (const b of reading.buttons) lastButtons.add(b);
      }
      for (const a of held) if (!reading.held.has(a)) core.release(GAMEPAD_SOURCE, a);
      for (const a of reading.held) if (!held.has(a)) core.press(GAMEPAD_SOURCE, a);
      held = new Set(reading.held);
      const edge = (action: PadAction) => bindings[action].some(rising);
      if (edge('info')) core.press(GAMEPAD_SOURCE, 'info');
      if (edge('pause')) core.press(GAMEPAD_SOURCE, 'pause');
      if (edge('up')) core.press(GAMEPAD_SOURCE, 'continue');
    } else {
      releaseAll();
      if (options.onMenu) {
        for (const [button, move] of MENU_BUTTONS) if (rising(button)) options.onMenu(move);
        if (bindings.pause.some(rising)) options.onMenu('back');
        if (reading.stick.has('up') && !lastStick.has('up')) options.onMenu('previous');
        if (reading.stick.has('down') && !lastStick.has('down')) options.onMenu('next');
      }
    }
    wasActive = active;
    lastButtons = new Set(reading.buttons);
    lastStick = new Set(reading.stick);
  };

  const loop = () => {
    if (disposed) return;
    poll();
    frame = env.requestFrame(loop);
  };
  const onChange = () => poll();
  if (env.getGamepads) {
    env.addEventListener?.('gamepadconnected', onChange);
    env.addEventListener?.('gamepaddisconnected', onChange);
    frame = env.requestFrame(loop);
  }
  options.onStatus?.(status);

  return {
    status: () => status,
    poll,
    dispose() {
      if (disposed) return;
      disposed = true;
      env.cancelFrame(frame);
      env.removeEventListener?.('gamepadconnected', onChange);
      env.removeEventListener?.('gamepaddisconnected', onChange);
      releaseAll();
    },
  };
}

/**
 * Moves through a menu's buttons with a controller: previous and next move the
 * focus (wrapping), activate clicks the focused one, back calls `onBack`.
 */
export function moveInMenu(root: HTMLElement | null, move: MenuMove, onBack: () => void): void {
  if (!root) return;
  if (move === 'back') {
    onBack();
    return;
  }
  const items = [...root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((el) => !el.closest('[hidden]'));
  if (items.length === 0) return;
  const current = items.indexOf(root.ownerDocument.activeElement as HTMLElement);
  if (move === 'activate') {
    (current >= 0 ? items[current]! : items[0]!).click();
    return;
  }
  const step = move === 'next' ? 1 : -1;
  const next = current < 0 ? 0 : (current + step + items.length) % items.length;
  items[next]!.focus({ preventScroll: true });
}
