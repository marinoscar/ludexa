/**
 * The stage box (#87; #94 fits the picture inside it, `viewport.ts`, `useStageFit.ts`):
 * the 8:5 picture scales to its box with crisp pixels, and the box is never
 * taller than the screen leaves room for, so the health and time row inside the
 * picture is always on screen (touch controls sit outside the box).
 */
import type { CSSProperties } from 'react';

/** Reserved height around the picture: the page's app bar and, with touch controls, their top row. */
export const STAGE_RESERVED_PX = 136;

/** Global rule for the canvas Phaser puts in the stage (it sizes it in CSS pixels). */
export const STAGE_CSS = `[data-adventure-stage] canvas { width: 100% !important; height: 100% !important; display: block; image-rendering: pixelated; image-rendering: crisp-edges; }`;

/** The box: full width, at most as wide as the screen's free height allows at 8:5. */
export const stageBoxStyle: CSSProperties = {
  position: 'relative',
  width: `min(100%, calc((100dvh - ${STAGE_RESERVED_PX}px) * 1.6))`,
  maxWidth: 960,
  marginInline: 'auto',
};
