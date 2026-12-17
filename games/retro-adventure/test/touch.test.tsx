// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInputCore } from '../src/input/core';
import { createTouchTracker, dpadDirections } from '../src/input/touch';
import { CONTEXT_LABELS, heroContext, prefersTouchControls, TouchController } from '../src/input/touch-controller';
import { adventureTheme } from '../src/manifest';

afterEach(cleanup);
const held = (core: ReturnType<typeof createInputCore>) => [...core.beginTick().held].sort();

describe('touch tracker (#87)', () => {
  it('three contacts at once; releasing one never releases another, in any order', () => {
    const core = createInputCore();
    const t = createTouchTracker(core);
    t.down(1, ['right']);
    t.down(2, ['up']);
    t.down(3, ['action']);
    expect(held(core)).toEqual(['action', 'right', 'up']);
    for (const order of [
      [1, 2, 3],
      [3, 1, 2],
      [2, 3, 1],
    ]) {
      t.reset();
      t.down(1, ['right']);
      t.down(2, ['up']);
      t.down(3, ['action']);
      core.beginTick();
      const left = new Set(['right', 'up', 'action']);
      const of: Record<number, string> = { 1: 'right', 2: 'up', 3: 'action' };
      for (const id of order) {
        t.up(id);
        left.delete(of[id]!);
        expect(held(core)).toEqual([...left].sort());
      }
    }
  });

  it('the same action on two fingers stays held until both lift; a keyboard hold survives a touch release', () => {
    const core = createInputCore();
    const t = createTouchTracker(core);
    t.down(1, ['up']);
    t.down(2, ['up']);
    core.press('keyboard', 'right');
    t.down(3, ['right']);
    core.beginTick();
    t.up(1);
    t.up(3);
    expect(held(core)).toEqual(['right', 'up']);
    t.up(2);
    expect(held(core)).toEqual(['right']);
  });

  it('a drag across the D-pad presses what it reaches and releases what it left', () => {
    const core = createInputCore();
    const t = createTouchTracker(core);
    t.down(7, ['left']);
    core.beginTick();
    t.move(7, ['left', 'up']);
    expect(held(core)).toEqual(['left', 'up']);
    t.move(7, ['right']);
    expect(held(core)).toEqual(['right']);
    t.move(7, []);
    core.beginTick();
    expect(held(core)).toEqual([]);
    t.move(99, ['down']); // a pointer the tracker does not own does nothing
    expect(held(core)).toEqual([]);
  });

  it('cancel, a lost capture and reset leave nothing stuck; an unknown up is ignored', () => {
    const core = createInputCore();
    const t = createTouchTracker(core);
    const changes = vi.fn();
    t.onChange(changes);
    t.down(1, ['right']);
    t.down(2, ['action']);
    t.up(1);
    t.up(1);
    t.up(42);
    core.beginTick();
    t.reset();
    core.beginTick();
    expect(held(core)).toEqual([]);
    expect(t.active().size).toBe(0);
    expect(changes).toHaveBeenCalledTimes(4);
  });

  it('Pause and Time are edges, not held', () => {
    const core = createInputCore();
    const t = createTouchTracker(core);
    t.down(5, ['pause']);
    expect(core.consume('pause')).toBe(true);
    expect(held(core)).toEqual([]);
  });
});

describe('D-pad zones (#87)', () => {
  const box = { left: 0, top: 0, width: 160, height: 160 };
  it('centre is neutral, axes and diagonals, overshoot keeps the direction', () => {
    expect(dpadDirections(80, 80, box)).toEqual([]);
    expect(dpadDirections(150, 80, box)).toEqual(['right']);
    expect(dpadDirections(10, 80, box)).toEqual(['left']);
    expect(dpadDirections(80, 10, box)).toEqual(['up']);
    expect(dpadDirections(80, 150, box)).toEqual(['down']);
    expect(dpadDirections(140, 20, box)).toEqual(['right', 'up']);
    expect(dpadDirections(20, 140, box)).toEqual(['left', 'down']);
    expect(dpadDirections(400, 80, box)).toEqual(['right']);
    expect(dpadDirections(80, 80, { ...box, width: 0 })).toEqual([]);
  });
});

describe('touch controller (#87)', () => {
  it('labels follow the hero, the action underneath does not', () => {
    expect(heroContext('running')).toBe('moving');
    expect(heroContext('hangstraight')).toBe('hanging');
    expect(heroContext('climbup')).toBe('hanging');
    expect(heroContext('strike')).toBe('fighting');
    expect(heroContext(null)).toBe('moving');
    const core = createInputCore();
    render(
      <TouchController core={core} theme={adventureTheme} context="fighting" enabled>
        <div />
      </TouchController>,
    );
    const block = screen.getByRole('button', { name: CONTEXT_LABELS.fighting.jump });
    fireEvent.pointerDown(block, { pointerId: 3 });
    expect(core.beginTick().held.has('up')).toBe(true);
    expect(block.getAttribute('aria-pressed')).toBe('true');
    fireEvent.pointerUp(block, { pointerId: 3 });
    core.beginTick();
    expect(core.beginTick().held.size).toBe(0);
  });

  it('pointerdown presses, pointercancel and lostpointercapture release, a short buzz on press only', () => {
    const core = createInputCore();
    const vibrate = vi.fn();
    render(
      <TouchController core={core} theme={adventureTheme} enabled vibrate={vibrate}>
        <div />
      </TouchController>,
    );
    const jump = screen.getByRole('button', { name: 'Jump' });
    const action = screen.getByRole('button', { name: 'Action' });
    fireEvent.pointerDown(jump, { pointerId: 1 });
    fireEvent.pointerDown(action, { pointerId: 2 });
    expect([...core.beginTick().held].sort()).toEqual(['action', 'up']);
    fireEvent.pointerCancel(jump, { pointerId: 1 });
    expect([...core.beginTick().held]).toEqual(['action']);
    fireEvent.lostPointerCapture(action, { pointerId: 2 });
    expect(core.beginTick().held.size).toBe(0);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(vibrate).toHaveBeenCalledWith(8);
  });

  it('disabled (paused, loading): presses do nothing and held contacts are dropped', () => {
    const core = createInputCore();
    const view = render(
      <TouchController core={core} theme={adventureTheme} enabled>
        <div data-testid="stage" />
      </TouchController>,
    );
    const stage = screen.getByTestId('stage');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Action' }), { pointerId: 1 });
    core.beginTick();
    view.rerender(
      <TouchController core={core} theme={adventureTheme} enabled={false}>
        <div data-testid="stage" />
      </TouchController>,
    );
    expect(screen.getByTestId('stage')).toBe(stage); // the stage never remounts
    core.beginTick();
    expect(core.beginTick().held.size).toBe(0);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Jump' }), { pointerId: 2 });
    expect(core.beginTick().held.size).toBe(0);
  });

  it('controls are touch-action none and refuse the context menu; the default is coarse pointers', () => {
    render(
      <TouchController core={null} theme={adventureTheme} enabled>
        <div />
      </TouchController>,
    );
    const pad = screen.getByRole('group', { name: 'Direction pad' });
    expect(pad.style.touchAction).toBe('none');
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    pad.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    for (const name of ['Jump', 'Action']) {
      const b = screen.getByRole('button', { name });
      expect(parseInt(b.style.width, 10)).toBeGreaterThanOrEqual(56);
    }
    expect(prefersTouchControls({ matchMedia: () => ({ matches: true }) as MediaQueryList })).toBe(true);
    expect(prefersTouchControls({ matchMedia: () => ({ matches: false }) as MediaQueryList })).toBe(false);
    expect(prefersTouchControls(undefined)).toBe(false);
  });
});
