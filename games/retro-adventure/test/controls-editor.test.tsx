// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createGameSettings } from '@ludexa/game-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adventureManifest, adventureTheme } from '../src/manifest';
import { BINDINGS_SETTING, CLASSIC_BINDINGS, type KeyBindings } from '../src/input/bindings';
import { ControlsEditor } from '../src/view/ControlsEditor';
import { PauseMenu } from '../src/view/PauseMenu';
import { AdventureSettingsView } from '../src/view/SettingsView';

afterEach(cleanup);

function renderEditor(initial: KeyBindings = CLASSIC_BINDINGS) {
  let current = initial;
  const onChange = vi.fn((next: KeyBindings) => {
    current = next;
    view.rerender(<ControlsEditor bindings={current} onChange={onChange} theme={adventureTheme} />);
  });
  const view = render(<ControlsEditor bindings={current} onChange={onChange} theme={adventureTheme} />);
  return { onChange, get: () => current };
}

const keyButton = (name: RegExp) => screen.getByRole('button', { name });

describe('controls editor (#86)', () => {
  it('changes a key with the next key pressed, and warns when it moves from another action', () => {
    const { get } = renderEditor();
    fireEvent.click(keyButton(/^Jump or climb, key 1: Up arrow/));
    const waiting = keyButton(/Press a key for Jump or climb/);
    expect(document.activeElement).toBe(waiting);
    fireEvent.keyDown(waiting, { code: 'Space', key: ' ' });
    expect(get().up).toEqual(['Space']);
    expect(get().info).toEqual([]);
    expect(screen.getByText(/It no longer does "Show time left"/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/No key: Show time left/);
  });

  it('Esc cancels, and Tab or a shortcut is refused without changing anything', () => {
    const { get, onChange } = renderEditor();
    fireEvent.click(keyButton(/^Move left, key 1/));
    fireEvent.keyDown(keyButton(/Press a key for Move left/), { code: 'Tab', key: 'Tab' });
    expect(screen.getByText(/can't be used/)).toBeTruthy();
    fireEvent.keyDown(keyButton(/Press a key for Move left/), { code: 'KeyR', key: 'r', ctrlKey: true });
    fireEvent.keyDown(keyButton(/Press a key for Move left/), { code: 'Escape', key: 'Escape' });
    expect(screen.getByText('Key change cancelled.')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(get()).toBe(CLASSIC_BINDINGS);
  });

  it('adds W A S D, and resets to the classic keys', () => {
    const { get } = renderEditor();
    fireEvent.click(screen.getByRole('checkbox', { name: /W A S D too/ }));
    expect(get().right).toEqual(['ArrowRight', 'KeyD']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to classic keys' }));
    expect(get()).toBe(CLASSIC_BINDINGS);
    expect((screen.getByRole('button', { name: 'Reset to classic keys' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('pause stays on Esc and cannot be changed', () => {
    renderEditor();
    expect(screen.queryByRole('button', { name: /^Pause, key/ })).toBeNull();
    expect(screen.getByText('Esc (always)')).toBeTruthy();
  });
});

describe('settings sheet on the game page (#86)', () => {
  it('stores the bindings per profile under the game settings, and reads them back', () => {
    const store = new Map<string, unknown>();
    const settings = createGameSettings('retro-adventure', { get: (k: string) => store.get(k), set: (k: string, v: unknown) => void store.set(k, v) } as never);
    const onClose = vi.fn();
    render(<AdventureSettingsView settings={settings} theme={adventureTheme} manifest={adventureManifest} onClose={onClose} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /W A S D too/ }));
    expect(store.get(`game.retro-adventure.${BINDINGS_SETTING}`)).toMatchObject({ left: ['ArrowLeft', 'KeyA'] });
    cleanup();
    render(<AdventureSettingsView settings={settings} theme={adventureTheme} manifest={adventureManifest} onClose={onClose} />);
    expect((screen.getByRole('checkbox', { name: /W A S D too/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('pause menu (#86)', () => {
  it('focuses Resume, Esc resumes, Tab stays inside', () => {
    const onResume = vi.fn();
    render(<PauseMenu theme={adventureTheme} bindings={CLASSIC_BINDINGS} onBindingsChange={() => undefined} onResume={onResume} onExit={() => undefined} />);
    const resume = screen.getByRole('button', { name: 'Resume' });
    expect(document.activeElement).toBe(resume);
    const exit = screen.getByRole('button', { name: 'Back to library' });
    exit.focus();
    fireEvent.keyDown(exit, { key: 'Tab' });
    expect(document.activeElement).toBe(resume);
    fireEvent.keyDown(resume, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(exit);
    fireEvent.keyDown(exit, { key: 'Escape', code: 'Escape' });
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('Esc while the controls editor waits for a key cancels the change, not the pause', () => {
    const onResume = vi.fn();
    render(<PauseMenu theme={adventureTheme} bindings={CLASSIC_BINDINGS} onBindingsChange={() => undefined} onResume={onResume} />);
    fireEvent.click(screen.getByRole('button', { name: 'Controls' }));
    fireEvent.click(keyButton(/^Move right, key 1/));
    fireEvent.keyDown(keyButton(/Press a key for Move right/), { code: 'Escape', key: 'Escape' });
    expect(onResume).not.toHaveBeenCalled();
    expect(screen.getByText('Key change cancelled.')).toBeTruthy();
  });
});
