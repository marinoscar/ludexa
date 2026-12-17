/**
 * The Ludexa shell's color tokens, light and dark, exactly as the brand doc
 * lists them (docs/brand/README.md, "Color tokens (the shell)"). The shell is
 * the library, statistics, achievements, profiles and settings; a game owns
 * its own theme inside its screen.
 *
 * Change a value here and in the brand doc together: the contrast test
 * (`src/__tests__/themeTokens.test.ts`) checks every text pair below.
 */
export type ThemeTone = 'light' | 'dark';

export interface ShellTokens {
  /** The L, primary buttons, links, selection. */
  primary: string;
  /** Text and icons on `primary`. */
  onPrimary: string;
  /** The piece in the mark, the main action (Resume), highlights. Never body text on a light background. */
  token: string;
  /** Text and icons on `token`. */
  onToken: string;
  /** The app icon plate, hero cards. */
  felt: string;
  /** Text on `felt`. */
  onFelt: string;
  /** Page. */
  background: string;
  /** Cards, panels. */
  surface: string;
  /** Chips, tiles, round buttons. */
  raised: string;
  /** Body text. */
  text: string;
  /** Secondary text, labels. */
  muted: string;
  /** Borders. */
  divider: string;
}

export const SHELL_TOKENS: Readonly<Record<ThemeTone, Readonly<ShellTokens>>> = {
  light: {
    primary: '#0E7C66', // Emerald
    onPrimary: '#FFFFFF',
    token: '#FFB020',
    onToken: '#0E1A16',
    felt: '#0F5B4A',
    onFelt: '#F4FBF8',
    background: '#F3F7F5', // Paper
    surface: '#FFFFFF',
    raised: '#E2EAE6',
    text: '#0E1A16',
    muted: '#51655E',
    divider: '#DCE5E1',
  },
  dark: {
    primary: '#4FE0B5', // Mint
    onPrimary: '#0B1512',
    token: '#FFC53D',
    onToken: '#0B1512',
    felt: '#0F5B4A',
    onFelt: '#F4FBF8',
    background: '#0B1512', // Night
    surface: '#13211D',
    raised: '#1B2D28',
    text: '#EAF3EF',
    muted: '#9DB3AB',
    divider: '#2A3F39',
  },
};

/** A text color and the background it is drawn on; each must reach 4.5:1. */
export interface TextPair {
  name: string;
  fg: string;
  bg: string;
}

/**
 * Every text-on-background pair the shell draws, for one tone. `token` is
 * listed only as a background (dark text on amber): amber on a light
 * background is for shapes, never text, so it is not a pair.
 */
export function textPairs(tone: ThemeTone): TextPair[] {
  const t = SHELL_TOKENS[tone];
  const pairs: TextPair[] = [];
  for (const [bgName, bg] of [
    ['background', t.background],
    ['surface', t.surface],
    ['raised', t.raised],
  ] as const) {
    pairs.push({ name: `text on ${bgName}`, fg: t.text, bg });
    pairs.push({ name: `muted on ${bgName}`, fg: t.muted, bg });
  }
  // Links and text buttons in the primary color, on the page and on cards.
  pairs.push({ name: 'primary on background', fg: t.primary, bg: t.background });
  pairs.push({ name: 'primary on surface', fg: t.primary, bg: t.surface });
  pairs.push({ name: 'onPrimary on primary', fg: t.onPrimary, bg: t.primary });
  pairs.push({ name: 'onToken on token', fg: t.onToken, bg: t.token });
  pairs.push({ name: 'onFelt on felt', fg: t.onFelt, bg: t.felt });
  return pairs;
}
