import { assertThemeContrast, checkThemeContrast, themeProblems } from '@ludexa/game-sdk';
import { describe, expect, it } from 'vitest';
import { SOLITAIRE_SAVE_SCHEMA_VERSION, optionsForMode, solitaireFelt, solitaireManifest } from '../src';

describe('solitaireManifest', () => {
  it('declares an offline cards game with draw-1 and draw-3 modes', () => {
    expect(solitaireManifest).toMatchObject({
      id: 'solitaire',
      name: 'Solitaire',
      offline: true,
      category: 'cards',
      saveSchemaVersion: 3,
      minPlayers: 1,
    });
    expect(SOLITAIRE_SAVE_SCHEMA_VERSION).toBe(solitaireManifest.saveSchemaVersion);
    expect(solitaireManifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(solitaireManifest.modes.map((m) => m.id)).toEqual(['draw-1', 'draw-3']);
  });

  it('maps each mode to its draw mode', () => {
    expect(optionsForMode('draw-1')).toEqual({ drawMode: 1, scoring: 'standard', timed: false });
    expect(optionsForMode('draw-3', { scoring: 'vegas' })).toEqual({ drawMode: 3, scoring: 'vegas', timed: false });
  });

  it('wears the Solitaire Felt theme of the brand, and every text pair passes 4.5:1', () => {
    expect(solitaireManifest.theme).toBe(solitaireFelt);
    expect(solitaireFelt.colors).toMatchObject({
      ground: '#0F5B4A', // Felt
      surface: '#0B4638', // Deep felt
      raised: '#12715C', // Card back
      text: '#F4FBF8', // Text
      muted: '#BFE9DB', // Muted
      primary: '#FFC53D', // Token
      onPrimary: '#10201B', // Suit black
    });
    expect(() => assertThemeContrast(solitaireFelt)).not.toThrow();
    expect(themeProblems(solitaireFelt)).toEqual([]);
    expect(checkThemeContrast(solitaireFelt).every((c) => c.ok)).toBe(true);
  });
});
