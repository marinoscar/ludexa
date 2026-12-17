import { BACKGROUND_COLOR, THEME_COLOR } from '@app/shared';

import { contrastRatio, createLudexaTheme, FONT_BODY, FONT_DISPLAY, MIN_TEXT_CONTRAST, SHELL_TOKENS, textPairs } from '../theme';

// The brand doc's promise: every text pair of the shell reaches 4.5:1, in both modes.
describe('contrastRatio', () => {
  it('computes the WCAG ratio, symmetric in its arguments', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#0E7C66', '#FFFFFF')).toBeCloseTo(contrastRatio('#FFFFFF', '#0E7C66'), 10);
  });

  it('refuses a color it cannot read, so a token typo fails loudly', () => {
    expect(() => contrastRatio('#12345', '#fff')).toThrow(/not a #rgb or #rrggbb/);
    expect(() => contrastRatio('rgba(0,0,0,0.5)', '#fff')).toThrow();
  });

  it('flags a pair below 4.5:1 (amber text on Paper is shapes-only)', () => {
    expect(contrastRatio(SHELL_TOKENS.light.token, SHELL_TOKENS.light.background)).toBeLessThan(MIN_TEXT_CONTRAST);
  });
});

describe.each(['light', 'dark'] as const)('the %s shell tokens', (tone) => {
  it.each(textPairs(tone).map((pair) => [pair.name, pair] as const))('%s meets 4.5:1', (_name, pair) => {
    expect(contrastRatio(pair.fg, pair.bg)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });

  it('builds the MUI theme from those tokens, with the brand fonts', () => {
    const theme = createLudexaTheme(tone);
    const t = SHELL_TOKENS[tone];
    expect(theme.palette.mode).toBe(tone);
    expect(theme.palette.primary.main).toBe(t.primary);
    expect(theme.palette.primary.contrastText).toBe(t.onPrimary);
    expect(theme.palette.secondary.main).toBe(t.token);
    expect(theme.palette.background.default).toBe(t.background);
    expect(theme.palette.background.paper).toBe(t.surface);
    expect(theme.palette.text.primary).toBe(t.text);
    expect(theme.palette.text.secondary).toBe(t.muted);
    expect(theme.palette.divider).toBe(t.divider);
    expect(theme.palette.brand.felt).toBe(t.felt);
    expect(theme.typography.fontFamily).toBe(FONT_BODY);
    for (const variant of ['body1', 'body2', 'subtitle1', 'subtitle2', 'caption', 'overline', 'button'] as const) {
      expect(theme.typography[variant].fontFamily).toBe(FONT_BODY);
    }
    for (const variant of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'score'] as const) {
      expect(theme.typography[variant].fontFamily).toBe(FONT_DISPLAY);
    }
    expect(FONT_DISPLAY.startsWith('"Bricolage Grotesque"')).toBe(true);
    expect(FONT_BODY.startsWith('"DM Sans"')).toBe(true);
  });
});

it('keeps identity.json (theme-color, manifest background) on the light tokens', () => {
  expect(THEME_COLOR.toLowerCase()).toBe(SHELL_TOKENS.light.primary.toLowerCase());
  expect(BACKGROUND_COLOR.toLowerCase()).toBe(SHELL_TOKENS.light.background.toLowerCase());
});
