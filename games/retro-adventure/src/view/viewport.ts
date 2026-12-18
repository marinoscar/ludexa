/**
 * The picture's size on screen (#94). The engine draws a 320 × 200 (8:5)
 * picture at twice its size; on screen it is shown with nearest-neighbour
 * scaling, at a whole number of device pixels per picture pixel where that
 * keeps at least `INTEGER_KEEP` (90 %, #188) of the largest fit, and otherwise at the
 * largest fit (still crisp: no smoothing). It is centred in its box, with the
 * rest letterboxed. Pure: the hook below measures, this decides.
 */
export const LOGICAL_WIDTH = 320;
export const LOGICAL_HEIGHT = 200;
/** A whole-number scale is used only when it keeps at least this share of the largest fit. */
export const INTEGER_KEEP = 0.9;

export interface StageFit {
  /** CSS pixels. */
  readonly width: number;
  readonly height: number;
  /** Device pixels per picture pixel. */
  readonly scale: number;
  /** True when `scale` is a whole number. */
  readonly integer: boolean;
}

/** The largest 8:5 picture in `width` × `height` CSS pixels at `dpr` device pixels per CSS pixel. */
export function fitStage(width: number, height: number, dpr = 1): StageFit {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const w = Math.max(0, Number.isFinite(width) ? width : 0);
  const h = Math.max(0, Number.isFinite(height) ? height : 0);
  const largest = Math.min((w * ratio) / LOGICAL_WIDTH, (h * ratio) / LOGICAL_HEIGHT);
  if (largest <= 0) return { width: 0, height: 0, scale: 0, integer: false };
  const whole = Math.floor(largest);
  const scale = whole >= 1 && whole / largest >= INTEGER_KEEP ? whole : largest;
  const cssWidth = Math.floor((LOGICAL_WIDTH * scale) / ratio);
  return { width: cssWidth, height: Math.floor((cssWidth * LOGICAL_HEIGHT) / LOGICAL_WIDTH), scale, integer: scale === whole };
}

/** Where the touch controls go (#188): beside the picture or below it. */
export type ControlsPlacement = 'beside' | 'below';

export interface PlacementInput {
  /** The free area, CSS pixels (the screen less the page's own bars). */
  readonly width: number;
  readonly height: number;
  /** One control column's width beside the picture (two columns). */
  readonly columnWidth: number;
  /** The control row's height below the picture. */
  readonly rowHeight: number;
  /** The Time and Pause row: above the picture beside, inside the control row below. */
  readonly topRowHeight?: number;
  readonly gap?: number;
  readonly dpr?: number;
}

/**
 * Beside or below, whichever leaves the larger picture (#188). A wide screen puts the
 * controls beside it; a tall or near-square one (a phone upright, an unfolded foldable,
 * a tablet) puts them below, so the picture can use the whole width.
 */
export function controlsPlacement({ width, height, columnWidth, rowHeight, topRowHeight = 0, gap = 8, dpr = 1 }: PlacementInput): ControlsPlacement {
  const beside = fitStage(width - 2 * (columnWidth + gap), height - topRowHeight, dpr);
  const below = fitStage(width, height - rowHeight - gap, dpr);
  return below.width > beside.width ? 'below' : 'beside';
}
