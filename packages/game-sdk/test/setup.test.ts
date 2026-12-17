import { describe, expect, it } from 'vitest';
import type { GameManifest, GameSettings } from '../src';
import { createGameServices, createGameSettings, createRng, newGameSetup } from '../src';
import { InMemorySettings } from '../src/testing';
import { counterManifest } from './counter';

const manifest: GameManifest = {
  ...counterManifest,
  id: 'cards',
  modes: [
    { id: 'easy', label: 'Easy' },
    { id: 'hard', label: 'Hard' },
  ],
};

interface Options {
  readonly mode: string;
  readonly speed: string;
}

/** A game whose new-game choices follow the player's settings. */
const game = {
  manifest,
  defaultMode: (settings: GameSettings) => settings.get<string>('mode', 'easy'),
  defaultOptions: (mode: string, settings: GameSettings): Options => ({ mode, speed: settings.get('speed', 'normal') }),
};

describe('createGameSettings', () => {
  it('stores a game key as game.<gameId>.<key> and falls back when it is missing', () => {
    const port = new InMemorySettings({ 'ludexa.sound': false });
    const settings = createGameSettings('cards', port);
    expect(settings.get('speed', 'normal')).toBe('normal');
    void settings.set('speed', 'fast');
    expect(port.values.get('game.cards.speed')).toBe('fast');
    expect(settings.get('speed', 'normal')).toBe('fast');
    expect(settings.get('sound', 'x')).toBe('x');
  });

  it('is the same view of the port as the session services', () => {
    const port = new InMemorySettings({ 'game.cards.speed': 'slow' });
    const services = createGameServices({ gameId: 'cards', settings: port, rng: createRng(1) });
    expect(services.settings.get('speed', 'normal')).toBe(createGameSettings('cards', port).get('speed', 'normal'));
  });
});

describe('newGameSetup', () => {
  it('uses the first mode and {} options for a game that declares neither hook', () => {
    expect(newGameSetup({ manifest }, createGameSettings('cards', new InMemorySettings()))).toEqual({ mode: 'easy', options: {} });
  });

  it('reads the saved preferences into the default mode and the options', () => {
    const settings = createGameSettings('cards', new InMemorySettings({ 'game.cards.mode': 'hard', 'game.cards.speed': 'fast' }));
    expect(newGameSetup(game, settings)).toEqual({ mode: 'hard', options: { mode: 'hard', speed: 'fast' } });
  });

  it('keeps the mode the player asked for over the preferred one', () => {
    const settings = createGameSettings('cards', new InMemorySettings({ 'game.cards.mode': 'hard' }));
    expect(newGameSetup(game, settings, 'easy').mode).toBe('easy');
  });

  it('falls back to the preferred mode, then the first, for an unknown mode (failure path)', () => {
    const preferred = createGameSettings('cards', new InMemorySettings({ 'game.cards.mode': 'hard' }));
    expect(newGameSetup(game, preferred, 'nightmare').mode).toBe('hard');
    const broken = createGameSettings('cards', new InMemorySettings({ 'game.cards.mode': 42 }));
    expect(newGameSetup(game, broken, null)).toEqual({ mode: 'easy', options: { mode: 'easy', speed: 'normal' } });
  });

  it('reads settings at call time: a changed preference applies to the next setup only', () => {
    const port = new InMemorySettings();
    const settings = createGameSettings('cards', port);
    const first = newGameSetup(game, settings);
    void settings.set('speed', 'fast');
    expect(first.options.speed).toBe('normal');
    expect(newGameSetup(game, settings).options.speed).toBe('fast');
  });
});
