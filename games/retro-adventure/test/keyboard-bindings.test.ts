import { describe, expect, it } from 'vitest';
import {
  actionForCode,
  assignKey,
  BINDABLE_ACTIONS,
  CLASSIC_BINDINGS,
  clearKey,
  hasWasd,
  isReservedCode,
  parseBindings,
  sameBindings,
  serializeBindings,
  unboundActions,
  withoutWasd,
  withWasd,
} from '../src/input/bindings';
import { keyLabel, loadLayoutMap } from '../src/input/key-labels';

describe('keyboard bindings (#86)', () => {
  it('classic defaults: arrows, both Shifts, Space, Enter, Esc', () => {
    expect(CLASSIC_BINDINGS.left).toEqual(['ArrowLeft']);
    expect(CLASSIC_BINDINGS.action).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(CLASSIC_BINDINGS.info).toEqual(['Space']);
    expect(CLASSIC_BINDINGS.continue).toEqual(['Enter']);
    expect(CLASSIC_BINDINGS.pause).toEqual(['Escape']);
    expect(unboundActions(CLASSIC_BINDINGS)).toEqual([]);
  });

  it('moving a key from another action reports the conflict and leaves that action without it', () => {
    const r = assignKey(CLASSIC_BINDINGS, 'up', 0, 'Space');
    expect(r.ok && r.movedFrom).toBe('info');
    expect(r.bindings.up).toEqual(['Space']);
    expect(r.bindings.info).toEqual([]);
    expect(unboundActions(r.bindings)).toEqual(['info']);
    expect(actionForCode(r.bindings, 'Space')).toBe('up');
    expect(actionForCode(r.bindings, 'ArrowUp')).toBeNull();
  });

  it('a second slot adds a key; reassigning a key the action has moves it, never duplicates', () => {
    const two = assignKey(CLASSIC_BINDINGS, 'left', 1, 'KeyJ');
    expect(two.bindings.left).toEqual(['ArrowLeft', 'KeyJ']);
    const swapped = assignKey(two.bindings, 'left', 0, 'KeyJ');
    expect(swapped.bindings.left).toEqual(['KeyJ']);
    const r = assignKey(CLASSIC_BINDINGS, 'action', 0, 'ShiftRight');
    expect(r.bindings.action).toEqual(['ShiftRight']);
  });

  it('refuses Tab, modifiers, function keys, system keys, Escape, and changes to pause', () => {
    for (const code of ['Tab', 'ControlLeft', 'AltRight', 'MetaLeft', 'F5', 'F12', 'ContextMenu', 'Escape']) {
      expect(isReservedCode(code)).toBe(true);
      expect(assignKey(CLASSIC_BINDINGS, 'left', 0, code)).toMatchObject({ ok: false, reason: 'reserved' });
    }
    expect(assignKey(CLASSIC_BINDINGS, 'pause', 0, 'KeyP')).toMatchObject({ ok: false, reason: 'fixed' });
    expect(assignKey(CLASSIC_BINDINGS, 'left', 2, 'KeyP')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(assignKey(CLASSIC_BINDINGS, 'left', 0, '<script>')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(clearKey(CLASSIC_BINDINGS, 'pause', 0)).toBe(CLASSIC_BINDINGS);
  });

  it('the W A S D set adds second keys and comes off again', () => {
    const wasd = withWasd(CLASSIC_BINDINGS);
    expect(wasd.left).toEqual(['ArrowLeft', 'KeyA']);
    expect(wasd.up).toEqual(['ArrowUp', 'KeyW']);
    expect(hasWasd(wasd)).toBe(true);
    expect(hasWasd(CLASSIC_BINDINGS)).toBe(false);
    expect(sameBindings(withoutWasd(wasd), CLASSIC_BINDINGS)).toBe(true);
    // A letter on another action is moved, never left on two actions.
    const taken = assignKey(CLASSIC_BINDINGS, 'action', 1, 'KeyW').bindings;
    const both = withWasd(taken);
    expect(both.up).toContain('KeyW');
    expect(both.action).toEqual(['ShiftLeft']);
  });

  it('stored values round-trip; anything invalid gives the classic keys', () => {
    const custom = assignKey(withWasd(CLASSIC_BINDINGS), 'action', 0, 'KeyK').bindings;
    const stored = JSON.parse(JSON.stringify(serializeBindings(custom)));
    expect(sameBindings(parseBindings(stored), custom)).toBe(true);
    expect(parseBindings({ left: ['KeyQ'] }).left).toEqual(['KeyQ']);
    expect(parseBindings({ left: ['KeyQ'] }).right).toEqual(['ArrowRight']);
    for (const bad of [null, 'x', [], 42, { left: 'ArrowLeft' }, { left: ['Tab'] }, { left: ['KeyA'], right: ['KeyA'] }, { left: ['a', 'b', 'c'] }, { pause: ['KeyP'] }, { pause: [] }, { up: [7] }]) {
      expect(parseBindings(bad)).toBe(CLASSIC_BINDINGS);
    }
    expect(BINDABLE_ACTIONS).toHaveLength(8);
  });
});

describe('key labels (#86)', () => {
  it('names keys and follows the layout for printable keys', () => {
    expect(keyLabel('ArrowLeft')).toBe('Left arrow');
    expect(keyLabel('ShiftRight')).toBe('Right Shift');
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Digit3')).toBe('3');
    expect(keyLabel('Semicolon')).toBe(';');
    const azerty = new Map([
      ['KeyW', 'z'],
      ['KeyA', 'q'],
      ['Semicolon', 'm'],
    ]);
    expect(keyLabel('KeyW', azerty)).toBe('Z');
    expect(keyLabel('KeyA', azerty)).toBe('Q');
    expect(keyLabel('Semicolon', azerty)).toBe('M');
    expect(keyLabel('ArrowUp', azerty)).toBe('Up arrow');
  });

  it('loads the layout map where the browser has one, and null otherwise', async () => {
    const map = new Map([['KeyQ', 'a']]);
    expect(await loadLayoutMap({ keyboard: { getLayoutMap: async () => map } })).toBe(map);
    expect(await loadLayoutMap({})).toBeNull();
    expect(await loadLayoutMap({ keyboard: { getLayoutMap: () => Promise.reject(new Error('SecurityError')) } })).toBeNull();
  });
});
