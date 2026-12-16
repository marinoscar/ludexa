import { describe, expect, it } from 'vitest';
import type { GameTheme } from '../src';
import { ThemeContrastError, assertThemeContrast, checkThemeContrast, contrastRatio, themeProblems } from '../src';

// The two game themes of docs/brand/README.md, mapped to the roles.
const bingoSunny: GameTheme = {
  id: 'bingo',
  mode: 'light',
  colors: {
    ground: '#FFF1C9',
    surface: '#FFFAEB',
    raised: '#FFE7A3',
    divider: '#F2D58A',
    text: '#3B1D00',
    muted: '#7A5320',
    primary: '#F26A1B',
    onPrimary: '#3B1D00',
    accent: '#FFC21A',
  },
};

const solitaireFelt: GameTheme = {
  id: 'solitaire',
  mode: 'dark',
  colors: {
    ground: '#0F5B4A',
    surface: '#0B4638',
    raised: '#12715C',
    divider: '#12715C',
    text: '#F4FBF8',
    muted: '#BFE9DB',
    primary: '#FFC53D',
    onPrimary: '#10201B',
    accent: '#FFC53D',
  },
};

describe('contrast', () => {
  it('computes WCAG ratios', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    // White on Emerald is a brand pair at >= 4.5:1.
    expect(contrastRatio('#FFFFFF', '#0E7C66')).toBeGreaterThanOrEqual(4.5);
  });

  it('accepts the brand game themes', () => {
    for (const theme of [bingoSunny, solitaireFelt]) {
      expect(themeProblems(theme)).toEqual([]);
      expect(() => assertThemeContrast(theme)).not.toThrow();
    }
  });

  it('checks every text pair and reports the failing one', () => {
    const failing: GameTheme = { ...bingoSunny, colors: { ...bingoSunny.colors, muted: '#E0C080' } };
    const checks = checkThemeContrast(failing);
    expect(checks.map((c) => c.pair)).toEqual([
      'text/ground',
      'text/surface',
      'text/raised',
      'muted/ground',
      'muted/surface',
      'onPrimary/primary',
    ]);
    const bad = checks.filter((c) => !c.ok).map((c) => c.pair);
    expect(bad).toEqual(['muted/ground', 'muted/surface']);
    expect(() => assertThemeContrast(failing)).toThrow(ThemeContrastError);
    expect(() => assertThemeContrast(failing)).toThrow(/muted\/ground/);
  });

  it('rejects white text on the brand Token (amber) as a primary action', () => {
    const theme: GameTheme = { ...solitaireFelt, colors: { ...solitaireFelt.colors, onPrimary: '#FFFFFF' } };
    expect(themeProblems(theme)).toEqual([expect.stringMatching(/^Contrast onPrimary\/primary/)]);
  });

  it('rejects a malformed color', () => {
    const theme = { ...bingoSunny, colors: { ...bingoSunny.colors, text: 'brown' } } as GameTheme;
    expect(themeProblems(theme)).toEqual(['Theme color text is not a #RRGGBB color']);
  });
});
