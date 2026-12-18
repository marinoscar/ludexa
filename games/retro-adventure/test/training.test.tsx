// @vitest-environment jsdom
// #95: the training room's lessons, the controls guide and Help, sound text cues, and Back.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACK_EVENT, onBack, requestBack, type GameSettings } from '@ludexa/game-sdk';
import { campaignOptions } from '../src/campaign/mode-settings';
import { isAdventureMode, rulesFor, TRAINING_GUARD_STRENGTH } from '../src/campaign/state';
import { campaignEngine } from '../src/campaign/engine';
import { LESSONS, lessonFor, readLessons, TRAINING_LESSONS_SETTING, trainingComplete } from '../src/campaign/training';
import { CLASSIC_BINDINGS, type KeyBindings } from '../src/input/bindings';
import { controlNames, fillControls, GUIDE_LIMITS, guideRows } from '../src/input/controls-guide';
import { DEFAULT_PAD_BINDINGS } from '../src/input/gamepad-bindings';
import { adventureManifest, adventureTheme } from '../src/manifest';
import { mixSounds, type SoundLike } from '../src/runtime/sound-mix';
import { guessDevice, HelpPanel } from '../src/view/HelpPanel';
import { PauseMenu } from '../src/view/PauseMenu';
import { readPresentation, SOUND_CUES_SETTING } from '../src/view/presentation';
import { AdventureSettingsView } from '../src/view/SettingsView';
import { cueFor, SOUND_CUES } from '../src/view/sound-cues';

afterEach(cleanup);

function settingsOf(values: Record<string, unknown> = {}): GameSettings & { values: Record<string, unknown> } {
  const store = { ...values };
  return {
    values: store,
    get: <T,>(key: string, fallback: T) => (key in store ? (store[key] as T) : fallback),
    set: async (key: string, value: unknown) => {
      store[key] = value;
    },
  } as unknown as GameSettings & { values: Record<string, unknown> };
}

const plain = (code: string) => code.replace(/^Key/, '').replace(/^Arrow/, '') ;
const input = (keys: KeyBindings = CLASSIC_BINDINGS) => ({ keys, pad: DEFAULT_PAD_BINDINGS, keyLabel: plain });

describe('the Training mode (#95)', () => {
  it('is a mode that is never timed or credited, with gentle guards', () => {
    expect(isAdventureMode('training')).toBe(true);
    expect(rulesFor('training')).toEqual({ timeLimitMs: null, guardStrength: TRAINING_GUARD_STRENGTH, credit: false });
    expect(campaignOptions('training', settingsOf())).toEqual({ mode: 'training' });
    expect(adventureManifest.modes.map((m) => m.id)).toContain('training');
  });

  it('starts on the first level and its save validates', () => {
    const s = campaignEngine.create({ mode: 'training' }, { next: () => 0 } as never);
    expect(s.level).toBe(1);
    expect(s.rules.credit).toBe(false);
    expect(() => campaignEngine.validate?.(s)).not.toThrow();
  });
});

describe('the lessons (#95)', () => {
  it('maps the engine action to a lesson, the careful steps by prefix', () => {
    expect(lessonFor('running')?.id).toBe('run');
    expect(lessonFor('step7')?.id).toBe('step');
    expect(lessonFor('stepfall')).toBeNull();
    expect(lessonFor('stoop')?.id).toBe('crouch');
    expect(lessonFor('runjump')?.id).toBe('runjump');
    expect(lessonFor('hang')?.id).toBe('climb');
    expect(lessonFor('strike')?.id).toBe('sword');
    expect(lessonFor('stand')).toBeNull();
    expect(lessonFor(null)).toBeNull();
  });

  it('reads stored lessons, dropping unknown ids and junk', () => {
    expect([...readLessons(settingsOf({ [TRAINING_LESSONS_SETTING]: ['run', 'nope', 3, 'climb'] }))]).toEqual(['run', 'climb']);
    expect(readLessons(settingsOf({ [TRAINING_LESSONS_SETTING]: 'run' })).size).toBe(0);
  });

  it('is complete with every required lesson; the sword and the climb (no guard, no ledge in the room) are not required', () => {
    const required = LESSONS.filter((l) => l.required).map((l) => l.id);
    expect(required).not.toContain('sword');
    expect(required).not.toContain('climb');
    expect(trainingComplete(new Set(required))).toBe(true);
    expect(trainingComplete(new Set(required.slice(1)))).toBe(false);
  });
});

describe('the controls guide (#95)', () => {
  it('names each control from the keyboard bindings, the controller bindings or the touch buttons', () => {
    expect(controlNames('keyboard', input()).action).toBe('ShiftLeft or ShiftRight');
    expect(controlNames('gamepad', input()).left).toBe('D-pad left or left stick left');
    expect(controlNames('gamepad', input()).up).toBe('A / Cross or D-pad up or left stick up');
    expect(controlNames('touch', input()).action).toBe('Action');
  });

  it('follows a remap and says when a control has no key', () => {
    const remapped = { ...CLASSIC_BINDINGS, up: ['KeyW'], down: [] };
    const names = controlNames('keyboard', input(remapped));
    expect(names.up).toBe('W');
    expect(names.down).toContain('no key');
    expect(fillControls('Press {up}.', names)).toBe('Press W.');
  });

  it('lists every lesson, then the time and pause, with no placeholder left', () => {
    for (const device of ['keyboard', 'touch', 'gamepad'] as const) {
      const rows = guideRows(device, input());
      expect(rows).toHaveLength(LESSONS.length + 2);
      for (const r of rows) expect(r.how).not.toMatch(/[{}]/);
    }
  });

  it('guesses the device: a connected controller, else a coarse pointer, else the keyboard', () => {
    const win = (pads: unknown[], coarse: boolean) => ({ navigator: { getGamepads: () => pads }, matchMedia: () => ({ matches: coarse }) }) as never;
    expect(guessDevice(win([null, { connected: true }], false))).toBe('gamepad');
    expect(guessDevice(win([], true))).toBe('touch');
    expect(guessDevice(win([], false))).toBe('keyboard');
    expect(guessDevice(win([], false), true)).toBe('touch');
  });
});

describe('Help (#95)', () => {
  it('shows the diagram for the device in use and lets the player look at the others', () => {
    render(<HelpPanel theme={adventureTheme} keys={CLASSIC_BINDINGS} pad={DEFAULT_PAD_BINDINGS} device="keyboard" />);
    const table = document.querySelector('[data-controls-diagram]')!;
    expect(table.getAttribute('data-controls-diagram')).toBe('keyboard');
    expect(screen.getByRole('button', { name: 'Keyboard (in use)' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Controller' }));
    expect(table.getAttribute('data-controls-diagram')).toBe('gamepad');
    expect(within(table as HTMLElement).getByRole('row', { name: /Crouch/ }).textContent).toContain('D-pad down');
    for (const line of GUIDE_LIMITS) expect(screen.getByText(line)).toBeTruthy();
  });

  it('updates the diagram after a remap', () => {
    const { rerender } = render(<HelpPanel theme={adventureTheme} keys={CLASSIC_BINDINGS} pad={DEFAULT_PAD_BINDINGS} device="keyboard" />);
    const crouch = () => screen.getByRole('row', { name: /Crouch/ }).textContent;
    expect(crouch()).toContain('Down');
    rerender(<HelpPanel theme={adventureTheme} keys={{ ...CLASSIC_BINDINGS, down: ['KeyS'] }} pad={DEFAULT_PAD_BINDINGS} device="keyboard" />);
    expect(crouch()).toContain('S');
    expect(crouch()).not.toContain('Down');
  });

  it('opens from the pause menu, which keeps the game paused', () => {
    const onResume = vi.fn();
    render(<PauseMenu theme={adventureTheme} bindings={CLASSIC_BINDINGS} onBindingsChange={() => undefined} onResume={onResume} help={{ keys: CLASSIC_BINDINGS, pad: DEFAULT_PAD_BINDINGS, device: 'touch' }} />);
    const button = screen.getByRole('button', { name: 'Help' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-controls-diagram="touch"]')).not.toBeNull();
    expect(onResume).not.toHaveBeenCalled();
  });

  it('is in the settings sheet as How to play', () => {
    render(<AdventureSettingsView settings={settingsOf()} theme={adventureTheme} manifest={adventureManifest} onClose={() => undefined} />);
    expect(screen.getByRole('heading', { name: 'How to play' })).toBeTruthy();
  });
});

describe('sound text cues (#95)', () => {
  it('are off by default and stored with the display settings', () => {
    expect(readPresentation(settingsOf()).soundCues).toBe(false);
    expect(readPresentation(settingsOf({ [SOUND_CUES_SETTING]: true })).soundCues).toBe(true);
  });

  it('have text for the sounds that carry information, none for others', () => {
    expect(cueFor('Footsteps')).toMatch(/guard/);
    expect(cueFor('GateComingDownSlow')).toMatch(/gate/i);
    expect(cueFor('Victory')).toBeNull();
    expect(cueFor('toString')).toBeNull();
    for (const text of Object.values(SOUND_CUES)) expect(text.length).toBeLessThan(40);
  });

  it('the mixer reports effects as they start, never music, and survives a failing listener', () => {
    const heard: string[] = [];
    const sounds: SoundLike[] = [];
    const m = { mute: false, _sounds: sounds, add: (key: string, volume = 1) => { const s = { key, volume }; sounds.push(s); return s; } };
    mixSounds(m, (key) => key === 'Theme', { muted: false, music: 1, effects: 1 }, (key) => heard.push(key));
    m.add('Footsteps');
    m.add('Theme');
    expect(heard).toEqual(['Footsteps']);
    const m2 = { mute: false, add: (key: string, volume = 1) => ({ key, volume }) };
    mixSounds(m2, () => false, { muted: false, music: 1, effects: 1 }, () => {
      throw new Error('listener');
    });
    expect(m2.add('Danger').volume).toBe(1);
  });
});

describe('the Back bridge (#95)', () => {
  it('is handled by the first listener that says so, and unhandled otherwise', () => {
    const target = new EventTarget();
    expect(requestBack(target)).toBe(false);
    const off = onBack(target, () => true);
    expect(requestBack(target)).toBe(true);
    off();
    expect(requestBack(target)).toBe(false);
    const declining = onBack(target, () => false);
    expect(requestBack(target)).toBe(false);
    declining();
    expect(BACK_EVENT).toBe('ludexa:back');
  });

  it('asks every listener at most once per Back', async () => {
    const target = new EventTarget();
    const a = vi.fn(() => true);
    const b = vi.fn(() => true);
    onBack(target, a);
    onBack(target, b);
    await act(async () => {
      expect(requestBack(target)).toBe(true);
    });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });
});
