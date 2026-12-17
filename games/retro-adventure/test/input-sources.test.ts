// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createInputCore } from '../src/input/core';
import { attachBasicKeyboard } from '../src/input/keyboard-basic';
import { clearInputOnLifecycle } from '../src/input/lifecycle';

const key = (type: string, code: string, extra: Partial<KeyboardEventInit> = {}) => new KeyboardEvent(type, { code, cancelable: true, ...extra });

describe('basic keyboard source', () => {
  it('feeds the core, ignores modifier shortcuts and stops on detach', () => {
    const target = new EventTarget();
    const core = createInputCore();
    const detach = attachBasicKeyboard(target, core);
    const right = key('keydown', 'ArrowRight');
    target.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(true);
    target.dispatchEvent(key('keydown', 'ShiftLeft'));
    target.dispatchEvent(key('keyup', 'ShiftLeft'));
    expect([...core.beginTick().held].sort()).toEqual(['action', 'right']);
    const reload = key('keydown', 'KeyR', { ctrlKey: true });
    target.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(false);
    target.dispatchEvent(key('keydown', 'Escape'));
    target.dispatchEvent(key('keydown', 'Escape', { repeat: true }));
    expect(core.consume('pause')).toBe(true);
    expect(core.consume('pause')).toBe(false);
    detach();
    expect(core.beginTick().held.size).toBe(0);
    target.dispatchEvent(key('keydown', 'ArrowLeft'));
    expect(core.beginTick().held.size).toBe(0);
  });
});

describe('lifecycle clearing', () => {
  it('clears on blur, pagehide, orientation change and a hidden page', () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const core = createInputCore();
    const detach = clearInputOnLifecycle(win, doc, core);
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
    detach();
    core.press('keyboard', 'left');
    core.beginTick();
    win.dispatchEvent(new Event('blur'));
    expect(core.frame().held.has('left')).toBe(true);
  });
});
