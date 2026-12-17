import { createShellTheme } from '@marinoscar/platform-web/shell/headless';
import { withTelemetryTokens } from '@marinoscar/platform-web/telemetry/headless';
import { createTheme, darken, lighten, type Theme } from '@mui/material/styles';
import type { CSSProperties } from 'react';

import { SHELL_TOKENS, type ShellTokens, type ThemeTone } from './tokens';

/** Headings, scores, card ranks, Bingo numbers and the wordmark (bundled: see `src/theme/fonts.ts`). */
export const FONT_DISPLAY = '"Bricolage Grotesque", "DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** Everything else (bundled: see `src/theme/fonts.ts`). */
export const FONT_BODY = '"DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

declare module '@mui/material/styles' {
  interface Palette {
    /** The brand doc's shell tokens for the current tone (felt, raised, token, ...). */
    brand: ShellTokens;
  }
  interface PaletteOptions {
    brand?: ShellTokens;
  }
  interface TypographyVariants {
    /** A score, a timer, a count: Bricolage Grotesque with tabular figures. */
    score: CSSProperties;
  }
  interface TypographyVariantsOptions {
    score?: CSSProperties;
  }
}

declare module '@mui/material/Typography' {
  interface TypographyPropsVariantOverrides {
    score: true;
  }
}

// The shell theme bakes its font into every variant, so each one is set here.
const body = { fontFamily: FONT_BODY };
const heading = (fontWeight: number, letterSpacing = '-0.02em') => ({ fontFamily: FONT_DISPLAY, fontWeight, letterSpacing });

/**
 * The Ludexa MUI theme for one tone: the platform shell's theme (so every
 * packaged page keeps working) with the brand doc's shell tokens as the
 * palette, DM Sans for text and Bricolage Grotesque for headings and scores.
 *
 * @param tone - `light` or `dark`.
 * @returns the theme; build it once at module scope.
 */
export function createLudexaTheme(tone: ThemeTone): Theme {
  const t = SHELL_TOKENS[tone];
  const shift = tone === 'light' ? darken : lighten;
  return createShellTheme(tone, {
    palette: {
      primary: { main: t.primary, light: lighten(t.primary, 0.2), dark: shift(t.primary, 0.2), contrastText: t.onPrimary },
      secondary: { main: t.token, light: lighten(t.token, 0.2), dark: darken(t.token, 0.15), contrastText: t.onToken },
      background: { default: t.background, paper: t.surface },
      text: { primary: t.text, secondary: t.muted },
      divider: t.divider,
      brand: { ...t },
    },
    extend: (shell) =>
      withTelemetryTokens(
        createTheme(shell, {
          typography: {
            fontFamily: FONT_BODY,
            h1: heading(800, '-0.04em'),
            h2: heading(800, '-0.03em'),
            h3: heading(800),
            h4: heading(700),
            h5: heading(700),
            h6: heading(700, '-0.01em'),
            body1: body,
            body2: body,
            subtitle1: body,
            subtitle2: body,
            caption: body,
            overline: body,
            button: { ...body, fontWeight: 600 },
            score: { fontFamily: FONT_DISPLAY, fontWeight: 800, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 },
          },
          components: {
            MuiAppBar: { styleOverrides: { root: { boxShadow: 'none', borderBottom: `1px solid ${t.divider}` } } },
            MuiButton: { styleOverrides: { root: { textTransform: 'none', fontWeight: 600 } } },
            MuiChip: { styleOverrides: { root: { backgroundColor: t.raised } } },
            MuiTypography: { defaultProps: { variantMapping: { score: 'span' } } },
          },
        }),
      ),
  });
}

/** The app's light and dark themes, for `ShellRoot themes={...}`. */
export const LUDEXA_THEMES = {
  light: createLudexaTheme('light'),
  dark: createLudexaTheme('dark'),
};
