// @vitest-environment jsdom
// #93: the pause menu's Restart level and New campaign ask first; sound and display settings.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameSettings } from '@ludexa/game-sdk';
import { campaignEngine } from '../src/campaign/engine';
import { campaignNewGameQuestion } from '../src/campaign/resume-line';
import { CLASSIC_BINDINGS } from '../src/input/bindings';
import { adventureManifest, adventureTheme } from '../src/manifest';
import { adventureModule } from '../src';
import { PauseMenu } from '../src/view/PauseMenu';
import {
  audioMixOf,
  EFFECTS_VOLUME_SETTING,
  flashingReduced,
  GAME_MUTE_SETTING,
  MUSIC_VOLUME_SETTING,
  prefersReducedMotion,
  readPresentation,
  REDUCED_FLASHING_SETTING,
  writePresentation,
} from '../src/view/presentation';
import { AdventureSettingsView } from '../src/view/SettingsView';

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

const base = { theme: adventureTheme, bindings: CLASSIC_BINDINGS, onBindingsChange: () => undefined, onResume: () => undefined };

describe('Add 15 minutes (#205)', () => {
  it('asks first, says what it costs, and adds time only after the player agrees', async () => {
    const onAddTime = vi.fn();
    render(<PauseMenu {...base} onAddTime={onAddTime} addTimeNote="The campaign still counts as finished, but no longer for Time to spare." />);
    const add = screen.getByRole('button', { name: 'Add 15 minutes' });
    add.focus();
    fireEvent.click(add);
    expect(screen.getByRole('alertdialog').textContent).toMatch(/Add 15 minutes to the clock\? The campaign still counts as finished, but no longer for Time to spare\./);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Not now' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Not now' })));
    expect(onAddTime).not.toHaveBeenCalled();
    fireEvent.click(add);
    const inQuestion = screen.getAllByRole('button', { name: 'Add 15 minutes' });
    await act(async () => fireEvent.click(inQuestion[inQuestion.length - 1]!));
    expect(onAddTime).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // The menu stays open (the game stays paused), with focus on Resume.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Resume' }));
  });

  it('is not offered when the host gives no way to add time (an untimed mode, a finished campaign)', () => {
    render(<PauseMenu {...base} onRestartLevel={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Add 15 minutes' })).toBeNull();
  });
});

describe('Restart level and New campaign (#93)', () => {
  it('Restart level asks first; Keep playing changes nothing and gives focus back', async () => {
    const onRestartLevel = vi.fn();
    render(<PauseMenu {...base} onRestartLevel={onRestartLevel} restartNote="The campaign clock keeps the time you have played." />);
    const restart = screen.getByRole('button', { name: 'Restart level' });
    restart.focus();
    fireEvent.click(restart);
    const question = screen.getByRole('alertdialog');
    expect(question.textContent).toMatch(/Restart this level from where you entered it\? The campaign clock keeps/);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep playing' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Keep playing' })));
    expect(onRestartLevel).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(restart);
    fireEvent.click(restart);
    const inQuestion = screen.getAllByRole('button', { name: 'Restart level' });
    fireEvent.click(inQuestion[inQuestion.length - 1]!);
    expect(onRestartLevel).toHaveBeenCalledOnce();
  });

  it('Esc answers the question with no, and only a second Esc resumes', () => {
    const onResume = vi.fn();
    const onNewCampaign = vi.fn();
    render(<PauseMenu {...base} onResume={onResume} onNewCampaign={onNewCampaign} newCampaignQuestion="Start a new campaign? Your Classic campaign on level 3 (4:05 played) ends and is not kept." />);
    fireEvent.click(screen.getByRole('button', { name: 'New campaign' }));
    expect(screen.getByRole('alertdialog').textContent).toMatch(/level 3 \(4:05 played\) ends/);
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onResume).not.toHaveBeenCalled();
    expect(onNewCampaign).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onResume).toHaveBeenCalledOnce();
  });

  it('New campaign ends the campaign only after Start a new campaign', () => {
    const onNewCampaign = vi.fn();
    render(<PauseMenu {...base} onNewCampaign={onNewCampaign} />);
    fireEvent.click(screen.getByRole('button', { name: 'New campaign' }));
    expect(onNewCampaign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start a new campaign' }));
    expect(onNewCampaign).toHaveBeenCalledOnce();
  });

  it('the host asks before New game ends a campaign in progress, in the campaign’s words, and not for a finished one', () => {
    const state = campaignEngine.create({ mode: 'classic' }, { next: () => 0 } as never);
    expect(adventureModule.newGameQuestion).toBe(campaignNewGameQuestion);
    expect(campaignNewGameQuestion(state)).toBe('Start a new campaign? Your Classic campaign on level 1 (0:00 played) ends and is not kept.');
    expect(campaignNewGameQuestion({ ...state, status: 'won' })).toBeNull();
  });

  it('every menu control has a name a screen reader reads', () => {
    render(<PauseMenu {...base} onExit={() => undefined} onRestartLevel={() => undefined} onNewCampaign={() => undefined} presentation={{ value: readPresentation(settingsOf()), onChange: () => undefined, deviceReducedMotion: false }} />);
    for (const button of screen.getAllByRole('button')) expect(button.textContent?.trim() || button.getAttribute('aria-label')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sound and display' }));
    for (const control of [...screen.getAllByRole('slider'), ...screen.getAllByRole('checkbox')]) expect(control.closest('label')?.textContent?.trim()).toBeTruthy();
  });
});

describe('sound and display settings (#93)', () => {
  it('defaults: music 70%, effects 100%, not muted, flashing follows the device, the line on, no retro lines', () => {
    const p = readPresentation(settingsOf());
    expect(p).toEqual({ music: 70, effects: 100, muted: false, ludexaMuted: false, reducedFlashing: null, hud: true, retroScreen: false, soundCues: false });
    expect(audioMixOf(p)).toEqual({ muted: false, music: 0.7, effects: 1 });
    expect(flashingReduced(p, true)).toBe(true);
    expect(flashingReduced(p, false)).toBe(false);
    expect(flashingReduced({ ...p, reducedFlashing: false }, true)).toBe(false);
  });

  it('bad stored values take the defaults; values are clamped', () => {
    const p = readPresentation(settingsOf({ [MUSIC_VOLUME_SETTING]: 400, [EFFECTS_VOLUME_SETTING]: 'loud', [GAME_MUTE_SETTING]: 'yes', [REDUCED_FLASHING_SETTING]: 1 }));
    expect(p).toMatchObject({ music: 100, effects: 100, muted: false, reducedFlashing: null });
  });

  it('Ludexa’s Sound switch mutes the game whatever its own settings say', () => {
    const p = readPresentation(settingsOf({ 'ludexa.sound': false, [MUSIC_VOLUME_SETTING]: 50 }));
    expect(p.ludexaMuted).toBe(true);
    expect(audioMixOf(p)).toEqual({ muted: true, music: 0.5, effects: 1 });
  });

  it('writes only what changed', () => {
    const settings = settingsOf();
    const next = writePresentation(settings, readPresentation(settings), { effects: 40, muted: true });
    expect(next).toMatchObject({ effects: 40, muted: true, music: 70 });
    expect(settings.values).toEqual({ [EFFECTS_VOLUME_SETTING]: 40, [GAME_MUTE_SETTING]: true });
  });

  it('reads the device’s reduced motion, and a broken matchMedia means no', () => {
    expect(prefersReducedMotion({ matchMedia: () => ({ matches: true }) as MediaQueryList })).toBe(true);
    expect(
      prefersReducedMotion({
        matchMedia: () => {
          throw new Error('no');
        },
      }),
    ).toBe(false);
    expect(prefersReducedMotion(undefined)).toBe(false);
  });

  it('the settings sheet changes the volumes, mute and display, and says when Ludexa’s sound is off', async () => {
    const settings = settingsOf({ 'ludexa.sound': false });
    render(<AdventureSettingsView settings={settings} theme={adventureTheme} manifest={adventureManifest} onClose={() => undefined} />);
    expect(screen.getByRole('dialog', { name: `${adventureManifest.name} settings` })).toBeTruthy();
    expect(document.querySelector('[data-ludexa-muted]')?.textContent).toMatch(/Sound is off for all of Ludexa/);
    expect((screen.getByRole('slider', { name: 'Music volume' }) as HTMLInputElement).disabled).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: 'Reduce flashing' })));
    await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: 'Retro screen lines (optional look)' })));
    await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: 'Show the level and time under the picture' })));
    expect(settings.values).toMatchObject({ [REDUCED_FLASHING_SETTING]: true, 'display.retroScreen': true, 'display.hud': false });
  });

  it('the volume sliders store their value', async () => {
    const settings = settingsOf();
    render(<AdventureSettingsView settings={settings} theme={adventureTheme} manifest={adventureManifest} onClose={() => undefined} />);
    await act(async () => fireEvent.change(screen.getByRole('slider', { name: 'Effects volume' }), { target: { value: '35' } }));
    expect(settings.values[EFFECTS_VOLUME_SETTING]).toBe(35);
    expect(settings.values[MUSIC_VOLUME_SETTING]).toBeUndefined();
  });
});
