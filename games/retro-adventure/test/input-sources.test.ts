// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createInputCore } from '../src/input/core';
import { assignKey, CLASSIC_BINDINGS, withWasd } from '../src/input/bindings';
import { attachKeyboard } from '../src/input/keyboard';
import { clearInputOnLifecycle } from '../src/input/lifecycle';

const key = (type: string, code: string, extra: Partial<KeyboardEventInit> = {}) => new KeyboardEvent(type, { code, cancelable: true, ...extra });

function surface() {
  const el = document.createElement('div');
  el.tabIndex = 0;
  document.body.append(el);
  return el;
}

describe('keyboard source (#86)', () => {
  it('feeds the core from the bindings, ignores modifier shortcuts and stops on detach', () => {
    const el = surface();
    const core = createInputCore();
    const detach = attachKeyboard({ surface: el, core, bindings: () => CLASSIC_BINDINGS, active: () => true });
    const right = key('keydown', 'ArrowRight');
    el.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(true);
    el.dispatchEvent(key('keydown', 'ShiftLeft'));
    el.dispatchEvent(key('keyup', 'ShiftLeft'));
    expect([...core.beginTick().held].sort()).toEqual(['action', 'right']);
    const reload = key('keydown', 'KeyR', { ctrlKey: true });
    el.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(false);
    const ctrlArrow = key('keydown', 'ArrowLeft', { metaKey: true });
    el.dispatchEvent(ctrlArrow);
    expect(ctrlArrow.defaultPrevented).toBe(false);
    el.dispatchEvent(key('keydown', 'Escape'));
    el.dispatchEvent(key('keydown', 'Escape', { repeat: true }));
    expect(core.consume('pause')).toBe(true);
    expect(core.consume('pause')).toBe(false);
    detach();
    expect(core.beginTick().held.size).toBe(0);
    el.dispatchEvent(key('keydown', 'ArrowLeft'));
    expect(core.beginTick().held.size).toBe(0);
  });

  it('either Shift holds the action; letting go of one keeps it while the other is down', () => {
    const el = surface();
    const core = createInputCore();
    attachKeyboard({ surface: el, core, bindings: () => CLASSIC_BINDINGS, active: () => true });
    el.dispatchEvent(key('keydown', 'ShiftLeft'));
    el.dispatchEvent(key('keydown', 'ShiftRight'));
    core.beginTick();
    el.dispatchEvent(key('keyup', 'ShiftRight'));
    expect(core.beginTick().held.has('action')).toBe(true);
    el.dispatchEvent(key('keyup', 'ShiftLeft'));
    expect(core.beginTick().held.has('action')).toBe(false);
  });

  it('a rapid tap between two ticks reaches the hero for one tick', () => {
    const el = surface();
    const core = createInputCore();
    attachKeyboard({ surface: el, core, bindings: () => CLASSIC_BINDINGS, active: () => true });
    el.dispatchEvent(key('keydown', 'ArrowUp'));
    el.dispatchEvent(key('keyup', 'ArrowUp'));
    expect(core.beginTick().held.has('up')).toBe(true);
    expect(core.beginTick().held.has('up')).toBe(false);
  });

  it('a remap applies at once; the old key passes through to the page', () => {
    const el = surface();
    const core = createInputCore();
    let bindings = CLASSIC_BINDINGS;
    attachKeyboard({ surface: el, core, bindings: () => bindings, active: () => true });
    bindings = withWasd(bindings);
    el.dispatchEvent(key('keydown', 'KeyD'));
    expect(core.beginTick().held.has('right')).toBe(true);
    el.dispatchEvent(key('keyup', 'KeyD'));
    const moved = assignKey(bindings, 'up', 0, 'KeyX');
    expect(moved.ok).toBe(true);
    bindings = moved.bindings;
    const arrow = key('keydown', 'ArrowUp');
    el.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(false);
    el.dispatchEvent(key('keydown', 'KeyX'));
    expect(core.beginTick().held.has('up')).toBe(true);
  });

  it('does nothing while not playing, from a text field, or for Tab; a key up still releases', () => {
    const el = surface();
    const field = document.createElement('input');
    el.append(field);
    const core = createInputCore();
    let playing = true;
    attachKeyboard({ surface: el, core, bindings: () => CLASSIC_BINDINGS, active: () => playing });
    el.dispatchEvent(key('keydown', 'ArrowLeft'));
    playing = false;
    const ignored = key('keydown', 'ArrowRight');
    el.dispatchEvent(ignored);
    expect(ignored.defaultPrevented).toBe(false);
    el.dispatchEvent(key('keyup', 'ArrowLeft'));
    expect(core.beginTick().held.size).toBe(1); // the tap latch of left, then nothing
    expect(core.beginTick().held.size).toBe(0);
    playing = true;
    const typed = key('keydown', 'ArrowLeft', { bubbles: true });
    field.dispatchEvent(typed);
    expect(typed.defaultPrevented).toBe(false);
    const tab = key('keydown', 'Tab');
    el.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(core.beginTick().held.size).toBe(0);
  });

  it('the surface losing focus releases every key', () => {
    const el = surface();
    const core = createInputCore();
    attachKeyboard({ surface: el, core, bindings: () => CLASSIC_BINDINGS, active: () => true });
    el.dispatchEvent(key('keydown', 'ArrowRight'));
    core.beginTick();
    el.dispatchEvent(new FocusEvent('blur'));
    expect(core.beginTick().held.size).toBe(0);
  });
});

describe('lifecycle clearing', () => {
  it('clears on blur, pagehide, orientation change and a hidden page', () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const core = createInputCore();
    const lost: string[] = [];
    const detach = clearInputOnLifecycle(win, doc, core, (reason) => lost.push(reason));
    for (const fire of [() => win.dispatchEvent(new Event('blur')), () => win.dispatchEvent(new Event('pagehide')), () => win.dispatchEvent(new Event('orientationchange'))]) {
      core.press('keyboard', 'left');
      core.beginTick();
      fire();
      expect(core.beginTick().held.size).toBe(0);
    }
    core.press('touch', 'up');
    core.beginTick();
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(core.frame().held.has('up')).toBe(true);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(core.beginTick().held.size).toBe(0);
    expect(lost).toEqual(['blur', 'pagehide', 'pagehide']);
    detach();
    core.press('keyboard', 'left');
    core.beginTick();
    win.dispatchEvent(new Event('blur'));
    expect(core.frame().held.has('left')).toBe(true);
  });
});
