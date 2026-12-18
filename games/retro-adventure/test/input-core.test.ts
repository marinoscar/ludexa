import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { createInputCore, resolveOpposites } from '../src/input/core';

const sorted = (s: ReadonlySet<string>) => [...s].sort();

describe('input core', () => {
  it('unions sources: releasing one never releases the same action held on another', () => {
    const core = createInputCore();
    core.press('keyboard', 'right');
    core.press('touch', 'right');
    core.beginTick();
    core.release('keyboard', 'right');
    expect(sorted(core.beginTick().held)).toEqual(['right']);
    core.release('touch', 'right');
    const f = core.beginTick();
    expect(f.held.size).toBe(0);
    expect(sorted(f.released)).toEqual(['right']);
  });

  it('reports pressed and released edges per tick, in order', () => {
    const core = createInputCore();
    core.press('keyboard', 'action');
    expect(sorted(core.beginTick().pressed)).toEqual(['action']);
    expect(core.beginTick().pressed.size).toBe(0);
    core.release('keyboard', 'action');
    expect(sorted(core.beginTick().released)).toEqual(['action']);
  });

  it('resolves opposite directions to neutral, and keeps the rest', () => {
    const core = createInputCore();
    core.press('keyboard', 'left');
    core.press('touch', 'right');
    core.press('keyboard', 'up');
    core.press('keyboard', 'action');
    expect(sorted(core.beginTick().held)).toEqual(['action', 'up']);
    expect(core.held('left') || core.held('right')).toBe(false);
    expect(sorted(resolveOpposites(new Set(['up', 'down', 'left'])))).toEqual(['left']);
  });

  it('latches a short tap for exactly one tick', () => {
    const core = createInputCore();
    core.press('touch', 'up');
    core.release('touch', 'up');
    expect(core.held('up')).toBe(false);
    expect(core.beginTick().held.has('up')).toBe(true);
    expect(core.held('up')).toBe(true);
    expect(core.beginTick().held.has('up')).toBe(false);
  });

  it('does not latch a release of an action the hero already saw', () => {
    const core = createInputCore();
    core.press('keyboard', 'left');
    core.beginTick();
    core.release('keyboard', 'left');
    expect(core.beginTick().held.has('left')).toBe(false);
  });

  it('treats key repeat as one press, never as movement', () => {
    const core = createInputCore();
    core.press('keyboard', 'right');
    core.beginTick();
    core.press('keyboard', 'right');
    core.press('keyboard', 'right');
    expect(core.beginTick().pressed.size).toBe(0);
  });

  it('latches an edge until consumed, once', () => {
    const core = createInputCore();
    const seen = vi.fn();
    core.onEdge(seen);
    core.press('keyboard', 'pause');
    expect(seen).toHaveBeenCalledWith('pause');
    expect(core.beginTick().pressed.has('pause')).toBe(true);
    expect(core.consume('pause')).toBe(true);
    expect(core.consume('pause')).toBe(false);
  });

  it('clears everything, and a released source drops only its own actions', () => {
    const core = createInputCore();
    core.press('gamepad', 'left');
    core.press('keyboard', 'action');
    core.press('keyboard', 'info');
    core.beginTick();
    core.releaseSource('gamepad');
    expect(sorted(core.beginTick().held)).toEqual(['action']);
    core.clear('blur');
    expect(core.frame().held.size).toBe(0);
    expect(core.consume('info')).toBe(false);
    expect(core.beginTick().held.size).toBe(0);
  });

  it('replays nothing after resume', () => {
    const core = createInputCore();
    core.press('keyboard', 'right');
    core.press('keyboard', 'continue');
    core.suspend('pause');
    core.press('keyboard', 'left');
    core.press('keyboard', 'info');
    core.release('keyboard', 'right');
    expect(core.suspended).toBe(true);
    core.resume();
    const f = core.beginTick();
    expect(f.held.size).toBe(0);
    expect(f.pressed.size).toBe(0);
    expect(core.consume('continue') || core.consume('info')).toBe(false);
    core.press('keyboard', 'up');
    expect(core.beginTick().held.has('up')).toBe(true);
  });

  it('ignores actions it does not know', () => {
    const core = createInputCore();
    core.press('keyboard', 'jump' as never);
    expect(core.beginTick().held.size).toBe(0);
  });
});

describe('the hero reads input only through the host', () => {
  const require = createRequire(import.meta.url);
  const runtime = readFileSync(require.resolve('../vendor/princejs/generated/retro-legacy-princejs.js'), 'utf8');

  it('keyL/R/U/D/S read PrinceJS.host.held (or the opt-in classic gestures) and nothing else', () => {
    const keys = { keyL: 'left', keyR: 'right', keyU: 'up', keyD: 'down', keyS: 'action' };
    for (const [key, action] of Object.entries(keys)) {
      const body = new RegExp(`PrinceJS\\.Kid\\.prototype\\.${key} = function \\(\\) \\{\\s*return ([^;]+);\\s*\\};`).exec(runtime);
      expect(body, key).not.toBeNull();
      expect(body![1]).toBe(`PrinceJS.host.held("${action}") || (PrinceJS.host.classicGestures() && this.pointer${key.slice(3)}())`);
    }
  });

  it('reads no Phaser key, cursor or gamepad state', () => {
    // Upstream creates cursor and Shift key objects but never reads them, and the keyboard
    // is stopped at boot (legacy-runtime.ts), so they never change: assert both.
    expect(runtime).not.toMatch(/\.(cursors|shiftKey)\.|keyboard\.isDown\b/);
    expect([...runtime.matchAll(/keyboard\.(addKey|createCursorKeys|addKeys)\(/g)]).toHaveLength(2);
    expect(runtime).not.toMatch(/gamepad\.start\(/);
    // The upstream gamepad helpers only call each other: no game code calls them.
    const start = runtime.indexOf('gamepadButtonPressedCheck: function');
    const end = runtime.indexOf('\n      },', runtime.indexOf('gamepadNextPressed: function'));
    expect(start).toBeGreaterThan(0);
    const outside = [...runtime.matchAll(/PrinceJS\.Utils\.gamepad\w+\(/g)].filter((m) => m.index! < start || m.index! > end);
    expect(outside.map((m) => m[0])).toEqual([]);
  });

  it('calls the tick hook once per simulation tick, before the hero updates', () => {
    const world = /updateWorld: function \(\) \{\s*PrinceJS\.host\.tick\(80\);\s*this\.level\.update\(\);\s*this\.kid\.updateActor\(\);/;
    expect(runtime).toMatch(world);
  });
});
