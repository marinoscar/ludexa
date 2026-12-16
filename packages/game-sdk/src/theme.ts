/**
 * A game's own color scheme (docs/brand/README.md, "Game themes"). It declares
 * the same roles as the shell and may be light or dark, whatever the shell is.
 */
export interface GameThemeColors {
  /** The page or table behind everything. */
  readonly ground: string;
  /** Cards and panels. */
  readonly surface: string;
  /** Chips, tiles, round buttons. */
  readonly raised: string;
  /** Borders. */
  readonly divider: string;
  /** Body text. */
  readonly text: string;
  /** Secondary text and labels. */
  readonly muted: string;
  /** The primary action. */
  readonly primary: string;
  /** Text and icons on the primary action. */
  readonly onPrimary: string;
  /** Highlights. Never body text. */
  readonly accent: string;
}

export interface GameTheme {
  /** Usually the game id, or `<game>-<variant>`. */
  readonly id: string;
  readonly mode: 'light' | 'dark';
  /** `#RRGGBB` values. */
  readonly colors: GameThemeColors;
}

export type ThemeRole = keyof GameThemeColors;

/** The brand doc's rule: every text pair keeps at least 4.5:1 contrast. */
export const MIN_TEXT_CONTRAST = 4.5;

/** The text pairs every game theme must pass: [foreground, background]. */
export const THEME_TEXT_PAIRS: readonly (readonly [ThemeRole, ThemeRole])[] = [
  ['text', 'ground'],
  ['text', 'surface'],
  ['text', 'raised'],
  ['muted', 'ground'],
  ['muted', 'surface'],
  ['onPrimary', 'primary'],
];

export interface ContrastCheck {
  /** `foreground/background`, for example `text/ground`. */
  readonly pair: string;
  readonly ratio: number;
  readonly required: number;
  readonly ok: boolean;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export const THEME_ROLES: readonly ThemeRole[] = [
  'ground',
  'surface',
  'raised',
  'divider',
  'text',
  'muted',
  'primary',
  'onPrimary',
  'accent',
];

/** True for a `#RRGGBB` color. */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2 relative luminance of a `#RRGGBB` color. */
export function relativeLuminance(hex: string): number {
  if (!isHexColor(hex)) throw new TypeError(`Not a #RRGGBB color: ${hex}`);
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 0xff) + 0.7152 * channel((n >> 8) & 0xff) + 0.0722 * channel(n & 0xff);
}

/** WCAG 2 contrast ratio between two `#RRGGBB` colors (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The contrast of every required text pair, with `ok` per pair. */
export function checkThemeContrast(theme: GameTheme): ContrastCheck[] {
  return THEME_TEXT_PAIRS.map(([fg, bg]) => {
    const ratio = contrastRatio(theme.colors[fg], theme.colors[bg]);
    return {
      pair: `${fg}/${bg}`,
      ratio: Math.round(ratio * 100) / 100,
      required: MIN_TEXT_CONTRAST,
      ok: ratio >= MIN_TEXT_CONTRAST,
    };
  });
}

/** Problems with a theme: a missing or malformed color, or a failing text pair. Empty when valid. */
export function themeProblems(theme: GameTheme): string[] {
  const problems: string[] = [];
  if (!theme || typeof theme !== 'object' || !theme.colors) return ['The theme has no colors'];
  if (theme.mode !== 'light' && theme.mode !== 'dark') problems.push(`Theme mode must be light or dark`);
  for (const role of THEME_ROLES) {
    if (!isHexColor(theme.colors[role])) problems.push(`Theme color ${role} is not a #RRGGBB color`);
  }
  if (problems.length > 0) return problems;
  for (const check of checkThemeContrast(theme)) {
    if (!check.ok) problems.push(`Contrast ${check.pair} is ${check.ratio}:1, needs ${check.required}:1`);
  }
  return problems;
}

export class ThemeContrastError extends Error {
  constructor(
    readonly themeId: string,
    readonly problems: readonly string[],
  ) {
    super(`Theme ${themeId}: ${problems.join('; ')}`);
    this.name = 'ThemeContrastError';
  }
}

/** Throws `ThemeContrastError` unless every color is valid and every text pair passes. */
export function assertThemeContrast(theme: GameTheme): void {
  const problems = themeProblems(theme);
  if (problems.length > 0) throw new ThemeContrastError(theme?.id ?? '(unknown)', problems);
}
