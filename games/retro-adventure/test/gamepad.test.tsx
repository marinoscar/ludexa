// @vitest-environment jsdom
// The gamepad source, its bindings and its settings (#89), on a fake Gamepad API.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_BINDINGS } from '../src/input/bindings';
import { createInputCore } from '../src/input/core';
import { attachGamepad, moveInMenu, readPad, stickDirections, type GamepadEnv, type PadLike } from '../src/input/gamepad';
import {
  assignButton,
  DEFAULT_PAD_BINDINGS,
  HOME_BUTTON,
  parseDeadZone,
  parsePadBindings,
  replaceButton,
  serializePadBindings,
  type PadBindings,
} from '../src/input/gamepad-bindings';
import { adventureTheme } from '../src/manifest';
import { ControlsTest } from '../src/view/ControlsTest';
import { GamepadSettings } from '../src/view/GamepadSettings';

afterEach(cleanup);

/** A controllable fake: pads by slot, frames stepped by hand. */
function fakeEnv() {
  const pads: Array<PadLike | null> = [null, null, null, null];
  const frames = new Map<number, () => void>();
  const listeners = new Map<string, Set<() => void>>();
  let next = 1;
  const env: GamepadEnv = {
    getGamepads: () => pads,
    requestFrame: (cb) => {
      const id = next++;
      frames.set(id, cb);
      return id;
    },
    cancelFrame: (id) => void frames.delete(id),
    addEventListener: (t, l) => (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(l),
    removeEventListener: (t, l) => void listeners.get(t)?.delete(l),
  };
  const pad = (index: number, opts: { id?: string; mapping?: string; down?: number[]; axes?: number[] } = {}): PadLike => ({
    index,
    id: opts.id ?? 'Test controller (standard)',
    mapping: opts.mapping ?? 'standard',
    connected: true,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (opts.down ?? []).includes(i), value: (opts.down ?? []).includes(i) ? 1 : 0 })),
    axes: opts.axes ?? [0, 0, 0, 0],
  });
  return {
    env,
    set(index: number, opts?: Parameters<typeof pad>[1] | null) {
      pads[index] = opts === null ? null : pad(index, opts);
    },
    /** Runs the pending animation frames once. */
    frame() {
      const due = [...frames.values()];
      frames.clear();
      for (const cb of due) cb();
    },
    pendingFrames: () => frames.size,
    fire: (type: string) => listeners.get(type)?.forEach((l) => l()),
  };
}

function source(fake: ReturnType<typeof fakeEnv>, extra: Partial<Parameters<typeof attachGamepad>[0]> = {}) {
  const core = createInputCore();
  let active = true;
  const onDisconnect = vi.fn();
  const onMenu = vi.fn();
  const s = attachGamepad({
    core,
    env: fake.env,
    bindings: () => DEFAULT_PAD_BINDINGS,
    deadZone: () => 0.5,
    active: () => active,
    onDisconnect,
    onMenu,
    ...extra,
  });
  return { core, s, onDisconnect, onMenu, setActive: (v: boolean) => (active = v) };
}

describe('gamepad bindings (#89)', () => {
  it('has the spec §5.2 defaults: D-pad moves, South jumps, East acts, West shows the time, Start pauses', () => {
    expect(DEFAULT_PAD_BINDINGS).toEqual({ left: [14], right: [15], up: [0, 12], down: [13], action: [1, 5], info: [2], pause: [9] });
  });
  it('moves a button from another action and says which', () => {
    const r = assignButton(DEFAULT_PAD_BINDINGS, 'info', 1);
    expect(r.ok && r.bindings.info).toEqual([2, 1]);
    expect(r.ok && r.bindings.action).toEqual([5]);
    expect(r.ok && r.movedFrom).toBe('action');
    const replaced = replaceButton(DEFAULT_PAD_BINDINGS, 'up', 3);
    expect(replaced.ok && replaced.bindings.up).toEqual([3]);
  });
  it('never binds Home, and a malformed stored value gives the defaults', () => {
    expect(assignButton(DEFAULT_PAD_BINDINGS, 'up', HOME_BUTTON)).toEqual({ ok: false, reason: 'reserved' });
    expect(assignButton(DEFAULT_PAD_BINDINGS, 'up', 40)).toEqual({ ok: false, reason: 'invalid' });
    expect(parsePadBindings({ ...serializePadBindings(DEFAULT_PAD_BINDINGS), up: [16] })).toBe(DEFAULT_PAD_BINDINGS);
    expect(parsePadBindings({ ...serializePadBindings(DEFAULT_PAD_BINDINGS), up: [14] })).toBe(DEFAULT_PAD_BINDINGS); // a duplicate
    expect(parsePadBindings('x')).toBe(DEFAULT_PAD_BINDINGS);
    const custom = { ...serializePadBindings(DEFAULT_PAD_BINDINGS), info: [3] };
    expect(parsePadBindings(custom)).toEqual(custom);
    expect(parseDeadZone(2)).toBe(0.9);
    expect(parseDeadZone(0)).toBe(0.15);
    expect(parseDeadZone('a')).toBe(0.5);
  });
});

describe('reading a controller (#89)', () => {
  it('has a stick dead zone with hysteresis', () => {
    expect(stickDirections([-0.49, 0], 0.5, new Set())).toEqual(new Set());
    expect(stickDirections([-0.5, 0], 0.5, new Set())).toEqual(new Set(['left']));
    expect(stickDirections([-0.45, 0], 0.5, new Set(['left']))).toEqual(new Set(['left'])); // held through the edge
    expect(stickDirections([-0.39, 0], 0.5, new Set(['left']))).toEqual(new Set());
  });
  it('maps buttons and the stick to actions; the stick never jumps', () => {
    const fake = fakeEnv();
    fake.set(0, { down: [0, 14], axes: [0, -1] });
    const r = readPad(fake.env.getGamepads!()[0]!, DEFAULT_PAD_BINDINGS, 0.5, new Set());
    expect([...r.held].sort()).toEqual(['left', 'up']);
    fake.set(0, { axes: [0.9, -0.9] });
    expect([...readPad(fake.env.getGamepads!()[0]!, DEFAULT_PAD_BINDINGS, 0.5, new Set()).held]).toEqual(['right']);
  });
});

describe('the gamepad source (#89)', () => {
  it('polls once per animation frame, selects a controller and drives the core', () => {
    const fake = fakeEnv();
    const { core, s } = source(fake);
    expect(fake.pendingFrames()).toBe(1);
    expect(s.status()).toMatchObject({ supported: true, connected: false });
    fake.set(0, { down: [0] }); // already down when it connects: not a press
    fake.frame();
    expect(s.status()).toMatchObject({ connected: true, name: 'Test controller (standard)', standard: true });
    expect(core.beginTick().held.size).toBe(0);
    fake.set(0, {});
    fake.frame();
    fake.set(0, { down: [0, 15] });
    fake.frame();
    const f = core.beginTick();
    expect([...f.held].sort()).toEqual(['right', 'up']);
    expect(f.pressed.has('continue')).toBe(true); // South also continues
    fake.set(0, { down: [15] });
    fake.frame();
    expect([...core.beginTick().released]).toEqual(['up']);
    s.dispose();
    expect(fake.pendingFrames()).toBe(0);
    expect(core.beginTick().held.size).toBe(0);
  });

  it('sends Start as pause and West as the time, once per press', () => {
    const fake = fakeEnv();
    const { core } = source(fake);
    fake.set(0, {});
    fake.frame();
    const edges: string[] = [];
    core.onEdge((e) => edges.push(e));
    fake.set(0, { down: [9, 2] });
    fake.frame();
    fake.frame(); // still down: no second press
    expect(edges.sort()).toEqual(['info', 'pause']);
  });

  it('IN-04: keyboard, touch and controller together; letting go of one keeps the others; opposites are neutral', () => {
    const fake = fakeEnv();
    const { core } = source(fake);
    fake.set(0, {});
    fake.frame();
    core.press('keyboard', 'right');
    core.press('touch:7', 'right');
    fake.set(0, { down: [15] });
    fake.frame();
    expect(core.beginTick().held.has('right')).toBe(true);
    fake.set(0, {});
    fake.frame(); // the controller lets go
    expect(core.beginTick().held.has('right')).toBe(true);
    core.release('keyboard', 'right');
    expect(core.beginTick().held.has('right')).toBe(true); // touch still holds it
    core.release('touch:7', 'right');
    expect(core.beginTick().held.has('right')).toBe(false);
    core.press('keyboard', 'left');
    fake.set(0, { down: [15] });
    fake.frame();
    const f = core.beginTick();
    expect(f.held.has('left') || f.held.has('right')).toBe(false); // left + right: neither
  });

  it('a disconnect releases everything and pauses; a reconnect is a fresh start', () => {
    const fake = fakeEnv();
    const { core, s, onDisconnect } = source(fake);
    fake.set(0, {});
    fake.frame();
    fake.set(0, { down: [14] });
    fake.frame();
    expect(core.beginTick().held.has('left')).toBe(true);
    fake.set(0, null);
    fake.fire('gamepaddisconnected');
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(core.beginTick().held.size).toBe(0);
    expect(s.status()).toMatchObject({ connected: false });
    fake.set(1, { down: [14], id: 'Second controller' }); // reconnects (another slot), D-pad still down
    fake.frame();
    expect(s.status()).toMatchObject({ connected: true, name: 'Second controller' });
    expect(core.beginTick().held.size).toBe(0);
    fake.set(1, {});
    fake.frame();
    fake.set(1, { down: [14] });
    fake.frame();
    expect(core.beginTick().held.has('left')).toBe(true);
  });

  it('keeps the selected controller while a second one connects', () => {
    const fake = fakeEnv();
    const { s } = source(fake);
    fake.set(1, { id: 'First' });
    fake.frame();
    fake.set(0, { id: 'Second' });
    fake.frame();
    expect(s.status().name).toBe('First');
  });

  it('while not playing it holds nothing and moves through the menu instead', () => {
    const fake = fakeEnv();
    const { core, onMenu, setActive } = source(fake);
    fake.set(0, {});
    fake.frame();
    fake.set(0, { down: [9] }); // Start pauses...
    fake.frame();
    setActive(false);
    fake.frame(); // ...and still down in the menu: not a "back"
    expect(onMenu).not.toHaveBeenCalled();
    fake.set(0, { down: [13] });
    fake.frame();
    fake.set(0, { down: [0], axes: [0, -0.9] });
    fake.frame();
    fake.set(0, { down: [9] });
    fake.frame();
    expect(onMenu.mock.calls.map((c) => c[0])).toEqual(['next', 'activate', 'previous', 'back']);
    expect(core.beginTick().held.size).toBe(0);
  });

  it('without the Gamepad API it says so and polls nothing', () => {
    const fake = fakeEnv();
    const env: GamepadEnv = { ...fake.env, getGamepads: undefined };
    const statuses: unknown[] = [];
    const s = attachGamepad({ core: createInputCore(), env, bindings: () => DEFAULT_PAD_BINDINGS, deadZone: () => 0.5, active: () => true, onStatus: (st) => statuses.push(st) });
    expect(s.status()).toMatchObject({ supported: false });
    expect(statuses).toHaveLength(1);
    expect(fake.pendingFrames()).toBe(0);
    s.dispose();
  });
});

describe('menu moves (#89)', () => {
  it('moves focus with wrap, activates the focused button, and goes back', () => {
    document.body.innerHTML = '<div id="m"><button>One</button><button>Two</button><div hidden><button>Hidden</button></div></div>';
    const root = document.getElementById('m')!;
    const [one, two] = [...root.querySelectorAll('button')];
    const clicked = vi.fn();
    two!.addEventListener('click', clicked);
    moveInMenu(root, 'next', () => undefined);
    expect(document.activeElement).toBe(one);
    moveInMenu(root, 'next', () => undefined);
    expect(document.activeElement).toBe(two);
    moveInMenu(root, 'next', () => undefined);
    expect(document.activeElement).toBe(one); // wraps, skips the hidden one
    moveInMenu(root, 'previous', () => undefined);
    moveInMenu(root, 'activate', () => undefined);
    expect(clicked).toHaveBeenCalledTimes(1);
    const back = vi.fn();
    moveInMenu(root, 'back', back);
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('controller settings and test (#89)', () => {
  function renderSettings(fake: ReturnType<typeof fakeEnv>) {
    let current: PadBindings = DEFAULT_PAD_BINDINGS;
    const onChange = vi.fn((next: PadBindings) => {
      current = next;
      view.rerender(<GamepadSettings bindings={current} onChange={onChange} deadZone={0.5} onDeadZoneChange={() => undefined} theme={adventureTheme} env={fake.env} />);
    });
    const view = render(<GamepadSettings bindings={current} onChange={onChange} deadZone={0.5} onDeadZoneChange={() => undefined} theme={adventureTheme} env={fake.env} />);
    return { get: () => current };
  }

  it('shows the controller, and remaps an action to the next button pressed', () => {
    const fake = fakeEnv();
    const { get } = renderSettings(fake);
    expect(screen.getByText(/No controller found/)).toBeTruthy();
    fake.set(0, { id: 'Pad Alpha' });
    act(() => fake.frame());
    expect(screen.getByText('Connected: Pad Alpha')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Jump, climb, continue: .*Change/ }));
    fake.set(0, { id: 'Pad Alpha', down: [HOME_BUTTON] });
    act(() => fake.frame());
    expect(screen.getByText(/Home belongs to the system/)).toBeTruthy();
    fake.set(0, { id: 'Pad Alpha', down: [3] });
    act(() => fake.frame());
    expect(get().up).toEqual([3]);
    expect(screen.getByText('Jump, climb, continue: Y / Triangle.')).toBeTruthy();
  });

  it('says controllers cannot be used where the API is missing', () => {
    const fake = fakeEnv();
    render(<GamepadSettings bindings={DEFAULT_PAD_BINDINGS} onChange={() => undefined} deadZone={0.5} onDeadZoneChange={() => undefined} theme={adventureTheme} env={{ ...fake.env, getGamepads: undefined }} />);
    expect(screen.getByText(/Controllers can't be used here/).getAttribute('data-pad-status')).toBe('unsupported');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('the controls test lights an action held on the controller and names the device', async () => {
    const fake = fakeEnv();
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    try {
      render(<ControlsTest keys={CLASSIC_BINDINGS} pad={DEFAULT_PAD_BINDINGS} deadZone={0.5} theme={adventureTheme} env={fake.env} />);
      fake.set(0, { id: 'Pad Alpha' });
      act(() => fake.frame());
      fake.set(0, { id: 'Pad Alpha', down: [14] });
      act(() => fake.frame());
      act(() => void vi.advanceTimersByTime(20));
      expect(document.querySelector('[data-test-action="left"]')!.getAttribute('data-on')).toBe('true');
      expect(screen.getByText('Last input: Pad Alpha')).toBeTruthy();
      const area = document.querySelector<HTMLElement>('[data-controls-test-area]')!;
      act(() => void fireEvent.keyDown(area, { code: 'ArrowRight', key: 'ArrowRight' }));
      act(() => void vi.advanceTimersByTime(20));
      expect(screen.getByText('Last input: Keyboard')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
