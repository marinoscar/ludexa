import { useTheme } from '@mui/material/styles';
import type { CSSProperties, ReactElement } from 'react';

import { FONT_DISPLAY } from '../theme/createLudexaTheme';
import { SHELL_TOKENS } from '../theme/tokens';

/**
 * The Corner mark's geometry, copied from the SVG masters in docs/brand/
 * (`ludexa-mark.svg`, `ludexa-lockup.svg`). The brand test checks the masters
 * still carry these values, so the logo and the icons come from one source.
 */
export const MARK_GEOMETRY = {
  viewBox: '0 0 120 120',
  lPath: 'M36 28V84H84',
  strokeWidth: 20,
  token: { cx: 75, cy: 45, r: 15 },
} as const;

/** The wordmark is always lowercase (docs/brand/README.md, "Wordmark"). */
export const WORDMARK = 'ludexa';
/** What a screen reader hears for every variant. */
export const BRAND_LABEL = 'Ludexa';

export type BrandLogoVariant = 'mark' | 'lockup' | 'mono';

export interface BrandLogoProps {
  /** `mark` (the L and the token), `lockup` (mark and wordmark) or `mono` (one color, `currentColor`). Default `mark`. */
  variant?: BrandLogoVariant;
  /** Height in px (the lockup is 10:3, the marks square). Default 40. */
  size?: number;
  /** Force the light or dark colors; by default the current theme's mode decides. */
  tone?: 'light' | 'dark';
  /** Hide from assistive technology when a visible "Ludexa" sits next to it. */
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
}

/**
 * The Ludexa logo as inline SVG, so the lockup's wordmark is set in the
 * bundled Bricolage Grotesque and the colors follow the theme (Emerald and
 * Token on light, Mint and the dark Token on dark). Accessible name "Ludexa".
 */
export function BrandLogo({ variant = 'mark', size = 40, tone, decorative = false, className, style }: BrandLogoProps): ReactElement {
  const theme = useTheme();
  const colors = SHELL_TOKENS[tone ?? (theme.palette.mode === 'dark' ? 'dark' : 'light')];
  const stroke = variant === 'mono' ? 'currentColor' : colors.primary;
  const fill = variant === 'mono' ? 'currentColor' : colors.token;
  const lockup = variant === 'lockup';
  const a11y = decorative ? { 'aria-hidden': true as const } : { role: 'img', 'aria-label': BRAND_LABEL };
  return (
    <svg
      viewBox={lockup ? '0 0 400 120' : MARK_GEOMETRY.viewBox}
      height={size}
      width={lockup ? (size * 400) / 120 : size}
      className={className}
      style={{ display: 'block', flexShrink: 0, ...style }}
      focusable="false"
      data-variant={variant}
      {...a11y}
    >
      <path
        d={MARK_GEOMETRY.lPath}
        fill="none"
        stroke={stroke}
        strokeWidth={MARK_GEOMETRY.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={MARK_GEOMETRY.token.cx} cy={MARK_GEOMETRY.token.cy} r={MARK_GEOMETRY.token.r} fill={fill} />
      {lockup && (
        <text x={118} y={88} fontFamily={FONT_DISPLAY} fontSize={84} fontWeight={800} letterSpacing={-3.4} fill={colors.text}>
          {WORDMARK}
        </text>
      )}
    </svg>
  );
}
