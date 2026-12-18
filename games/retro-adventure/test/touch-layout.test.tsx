// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createGameSettings } from '@ludexa/game-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TOUCH_LAYOUT,
  groupPosition,
  layoutKey,
  normalise,
  overlaps,
  parseTouchLayout,
  placeGroup,
  separate,
  usableRegion,
  withoutPositions,
  withPosition,
} from '../src/input/touch-layout';
import { adventureManifest, adventureTheme } from '../src/manifest';
import { AdventureSettingsView } from '../src/view/SettingsView';
import { TouchSettings } from '../src/view/TouchSettings';

afterEach(cleanup);

describe('touch layout rules (#88)', () => {
  const region = { x: 0, y: 0, width: 200, height: 400 };
  const group = { width: 160, height: 160 };

  it('a group placed by its normalised centre stays whole inside its region', () => {
    expect(placeGroup(region, group, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, width: 160, height: 160 });
    expect(placeGroup(region, group, { x: 1, y: 1 })).toEqual({ x: 40, y: 240, width: 160, height: 160 });
    expect(placeGroup(region, group, { x: 7, y: -3 })).toEqual({ x: 40, y: 0, width: 160, height: 160 });
    // A region smaller than the group centres it rather than pushing it out one side.
    expect(placeGroup({ x: 0, y: 0, width: 100, height: 100 }, group, { x: 1, y: 1 })).toEqual({ x: -30, y: -30, width: 160, height: 160 });
  });

  it('dragging: the normalised position round-trips through placement', () => {
    const at = normalise(region, group, { x: 20, y: 120 });
    expect(at).toEqual({ x: 0.5, y: 0.5 });
    expect(placeGroup(region, group, at)).toMatchObject({ x: 20, y: 120 });
    expect(normalise(region, group, { x: -500, y: 9999 })).toEqual({ x: 0, y: 1 });
  });

  it('safe-area insets shrink a region only where it touches the screen edge', () => {
    const viewport = { width: 915, height: 412 };
    const insets = { top: 0, right: 44, bottom: 20, left: 44 };
    expect(usableRegion({ x: 0, y: 60, width: 184, height: 352 }, insets, viewport)).toEqual({ x: 44, y: 60, width: 140, height: 332 });
    expect(usableRegion({ x: 300, y: 60, width: 100, height: 100 }, insets, viewport)).toEqual({ x: 300, y: 60, width: 100, height: 100 });
  });

  it('overlap: detected, and a moved group is pushed the shortest way out, staying in its region', () => {
    const fixed = { x: 0, y: 0, width: 100, height: 100 };
    expect(overlaps({ x: 99, y: 0, width: 10, height: 10 }, fixed)).toBe(true);
    expect(overlaps({ x: 100, y: 0, width: 10, height: 10 }, fixed)).toBe(false);
    const area = { x: 0, y: 0, width: 300, height: 300 };
    const pushed = separate({ x: 80, y: 20, width: 60, height: 60 }, fixed, area);
    expect(pushed).toEqual({ x: 100, y: 20, width: 60, height: 60 });
    expect(overlaps(pushed, fixed)).toBe(false);
    // No way out inside the region: unchanged (the caller keeps the last good place).
    const tight = { x: 0, y: 0, width: 120, height: 120 };
    expect(separate({ x: 50, y: 50, width: 60, height: 60 }, fixed, tight)).toEqual({ x: 50, y: 50, width: 60, height: 60 });
  });

  it('positions are kept per device class and orientation, and reset per orientation', () => {
    expect(layoutKey(915, 412)).toBe('phone-landscape');
    expect(layoutKey(412, 915)).toBe('phone-portrait');
    expect(layoutKey(1280, 800)).toBe('tablet-landscape');
    expect(layoutKey(800, 1280)).toBe('tablet-portrait');
    const a = withPosition(DEFAULT_TOUCH_LAYOUT, 'phone-landscape', 'move', { x: 0.1, y: 0.9 });
    const b = withPosition(a, 'phone-portrait', 'buttons', { x: 2, y: -1 });
    expect(groupPosition(b, 'phone-landscape', 'move')).toEqual({ x: 0.1, y: 0.9 });
    expect(groupPosition(b, 'phone-portrait', 'buttons')).toEqual({ x: 1, y: 0 });
    expect(groupPosition(b, 'tablet-landscape', 'move')).toEqual({ x: 0.5, y: 0.6 });
    const c = withoutPositions(b, 'phone-landscape');
    expect(groupPosition(c, 'phone-landscape', 'move')).toEqual({ x: 0.5, y: 0.6 });
    expect(groupPosition(c, 'phone-portrait', 'buttons')).toEqual({ x: 1, y: 0 });
  });

  it('stored values round-trip as JSON; invalid fields take their defaults', () => {
    const custom = withPosition({ ...DEFAULT_TOUCH_LAYOUT, style: 'joystick', size: 'large', opacity: 0.5, spacing: 'wide', mirror: true, deadZone: 0.4 }, 'tablet-portrait', 'move', { x: 0.2, y: 0.3 });
    expect(parseTouchLayout(JSON.parse(JSON.stringify(custom)))).toEqual(custom);
    expect(parseTouchLayout(null)).toBe(DEFAULT_TOUCH_LAYOUT);
    expect(parseTouchLayout('x')).toBe(DEFAULT_TOUCH_LAYOUT);
    const bad = parseTouchLayout({ style: 'mouse', size: 'huge', opacity: 9, spacing: 3, mirror: 'yes', deadZone: 0, positions: { 'phone-landscape': { move: { x: 'a' }, buttons: { x: 0.2, y: 0.4 } }, nope: { move: { x: 0, y: 0 } } } });
    expect(bad).toMatchObject({ style: 'buttons', size: 'medium', opacity: 1, spacing: 'normal', mirror: false, deadZone: 0.1 });
    expect(bad.positions).toEqual({ 'phone-landscape': { buttons: { x: 0.2, y: 0.4 } } });
  });
});

describe('touch settings (#88)', () => {
  it('changes style, size, spacing, opacity, mirror and dead zone; reset restores the defaults', () => {
    let layout = DEFAULT_TOUCH_LAYOUT;
    const onChange = vi.fn((next) => {
      layout = next;
      view.rerender(<TouchSettings layout={layout} onChange={onChange} physical="ask" onPhysicalChange={() => undefined} theme={adventureTheme} />);
    });
    const view = render(<TouchSettings layout={layout} onChange={onChange} physical="ask" onPhysicalChange={() => undefined} theme={adventureTheme} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Large' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Wide' }));
    fireEvent.change(screen.getByLabelText(/Opacity/), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Left-handed/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Floating joystick' }));
    fireEvent.change(screen.getByLabelText(/dead zone/), { target: { value: '45' } });
    expect(layout).toMatchObject({ size: 'large', spacing: 'wide', opacity: 0.4, mirror: true, style: 'joystick', deadZone: 0.45 });
    fireEvent.click(screen.getByRole('radio', { name: 'Classic gestures' }));
    expect(screen.queryByRole('radio', { name: 'Large' })).toBeNull();
    expect(screen.getByText(/left or right third to move/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset touch controls' }));
    expect(layout).toBe(DEFAULT_TOUCH_LAYOUT);
  });

  it('the game page sheet stores the touch layout and the physical-input choice per profile', () => {
    const store = new Map<string, unknown>();
    const settings = createGameSettings('retro-adventure', { get: (k: string) => store.get(k), set: (k: string, v: unknown) => void store.set(k, v) } as never);
    render(<AdventureSettingsView settings={settings} theme={adventureTheme} manifest={adventureManifest} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Left-handed/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Hide touch controls' }));
    expect(store.get('game.retro-adventure.touch.layout')).toMatchObject({ mirror: true });
    expect(store.get('game.retro-adventure.touch.physicalInput')).toBe('hide');
    cleanup();
    render(<AdventureSettingsView settings={settings} theme={adventureTheme} manifest={adventureManifest} onClose={() => undefined} />);
    expect((screen.getByRole('checkbox', { name: /Left-handed/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: 'Hide touch controls' }) as HTMLInputElement).checked).toBe(true);
  });
});
