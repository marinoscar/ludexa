// @vitest-environment jsdom
// #91: the pause menu says whether the campaign is saved, and Save and exit leaves only once it is.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_BINDINGS } from '../src/input/bindings';
import { adventureTheme } from '../src/manifest';
import { PauseMenu } from '../src/view/PauseMenu';

afterEach(cleanup);

const base = { theme: adventureTheme, bindings: CLASSIC_BINDINGS, onBindingsChange: () => undefined, onResume: () => undefined };

describe('the pause menu and saving', () => {
  it('shows saved, saving and not saved', () => {
    const { rerender } = render(<PauseMenu {...base} saveStatus="pending" />);
    expect(screen.getByRole('status').textContent).toBe('Saving…');
    rerender(<PauseMenu {...base} saveStatus="saved" />);
    expect(screen.getByRole('status').textContent).toMatch(/Continue starts again at the beginning of this level/);
    rerender(<PauseMenu {...base} saveStatus="failed" />);
    expect(screen.getByRole('status').getAttribute('data-save-status')).toBe('failed');
  });

  it('Save and exit leaves once the save is confirmed', async () => {
    const onExit = vi.fn();
    const onSaveAndExit = vi.fn(async () => {
      onExit();
      return true;
    });
    render(<PauseMenu {...base} onExit={onExit} onSaveAndExit={onSaveAndExit} saveStatus="saved" />);
    expect(screen.queryByRole('button', { name: 'Back to library' })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save and exit' })));
    expect(onSaveAndExit).toHaveBeenCalledOnce();
    expect(onExit).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a failed save keeps the player in the game and says so; leaving is their choice', async () => {
    const onExit = vi.fn();
    render(<PauseMenu {...base} onExit={onExit} onSaveAndExit={async () => false} saveStatus="failed" />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save and exit' })));
    expect(screen.getByRole('alert').textContent).toMatch(/could not be saved/);
    expect(onExit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(onExit).toHaveBeenCalledOnce();
  });
});
