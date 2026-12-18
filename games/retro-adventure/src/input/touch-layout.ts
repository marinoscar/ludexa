/**
 * Touch control layout (#88, spec §5.3): the player's choices for the
 * on-screen controls, and the placement rules. Pure: no DOM, no React.
 *
 * - Style: visible buttons (the default on touch), Classic gestures (the
 *   original screen regions; no D-pad or buttons, Time and Pause stay) or a
 *   floating joystick (digital output only, with a dead zone).
 * - Size preset, opacity, spacing between Jump and Action, a left-handed
 *   mirror (D-pad right, buttons left).
 * - Positions: each group (the D-pad or joystick area, and Jump + Action) is
 *   placed by its centre, normalised 0..1 inside its own region (a side
 *   column in landscape, half the bottom row in portrait). Regions never
 *   include the picture, so a control can never cover health or time; a
 *   group is clamped so it stays whole inside its region and out of the
 *   safe-area insets, and two groups never overlap.
 * - Stored per device class and orientation (`phone-landscape`, ...), all in
 *   one per-profile game setting (`touch.layout`), offline. A stored value
 *   that does not validate gives the defaults.
 */

export type ControlStyle = 'buttons' | 'gestures' | 'joystick';
export type SizePreset = 'small' | 'medium' | 'large';
export type Spacing = 'compact' | 'normal' | 'wide';
export type DeviceClass = 'phone' | 'tablet';
export type Orientation = 'landscape' | 'portrait';
export type LayoutKey = `${DeviceClass}-${Orientation}`;
export type GroupId = 'move' | 'buttons';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface TouchLayout {
  readonly style: ControlStyle;
  readonly size: SizePreset;
  /** 0.3 (faint) to 1 (solid). */
  readonly opacity: number;
  readonly spacing: Spacing;
  readonly mirror: boolean;
  /** The floating joystick's dead zone, a fraction of its radius (0.1 to 0.5). */
  readonly deadZone: number;
  /** Per device class and orientation, each group's normalised centre in its region. */
  readonly positions: Readonly<Partial<Record<LayoutKey, Readonly<Partial<Record<GroupId, Point>>>>>>;
}

export const TOUCH_LAYOUT_SETTING = 'touch.layout';
export const CONTROL_STYLES: readonly ControlStyle[] = ['buttons', 'gestures', 'joystick'];
export const SIZE_PRESETS: readonly SizePreset[] = ['small', 'medium', 'large'];
export const SPACINGS: readonly Spacing[] = ['compact', 'normal', 'wide'];
export const LAYOUT_KEYS: readonly LayoutKey[] = ['phone-landscape', 'phone-portrait', 'tablet-landscape', 'tablet-portrait'];

export const STYLE_LABELS: Readonly<Record<ControlStyle, string>> = { buttons: 'Buttons', gestures: 'Classic gestures', joystick: 'Floating joystick' };
export const SIZE_LABELS: Readonly<Record<SizePreset, string>> = { small: 'Small', medium: 'Medium', large: 'Large' };
export const SPACING_LABELS: Readonly<Record<Spacing, string>> = { compact: 'Compact', normal: 'Normal', wide: 'Wide' };

/** The scale each preset applies to the controls' base sizes. Small still keeps Jump and Action at 56 px. */
export const SIZE_SCALE: Readonly<Record<SizePreset, number>> = { small: 0.8, medium: 1, large: 1.25 };
/** The gap between Jump and Action, in CSS px. */
export const SPACING_PX: Readonly<Record<Spacing, number>> = { compact: 12, normal: 20, wide: 36 };

export const DEFAULT_TOUCH_LAYOUT: TouchLayout = Object.freeze({
  style: 'buttons',
  size: 'medium',
  opacity: 0.85,
  spacing: 'normal',
  mirror: false,
  deadZone: 0.25,
  positions: Object.freeze({}),
});

/** The default centre of each group in its region: the middle, a little low (thumbs rest low). */
export const DEFAULT_POSITION: Readonly<Record<GroupId, Point>> = { move: { x: 0.5, y: 0.6 }, buttons: { x: 0.5, y: 0.6 } };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function layoutKey(width: number, height: number): LayoutKey {
  const device: DeviceClass = Math.min(width, height) < 600 ? 'phone' : 'tablet';
  return `${device}-${width >= height ? 'landscape' : 'portrait'}`;
}

/** Read a stored layout; anything invalid takes its default (field by field for the scalars). */
export function parseTouchLayout(value: unknown): TouchLayout {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return DEFAULT_TOUCH_LAYOUT;
  const raw = value as Record<string, unknown>;
  const d = DEFAULT_TOUCH_LAYOUT;
  const positions: Partial<Record<LayoutKey, Partial<Record<GroupId, Point>>>> = {};
  if (typeof raw.positions === 'object' && raw.positions !== null && !Array.isArray(raw.positions)) {
    for (const key of LAYOUT_KEYS) {
      const entry = (raw.positions as Record<string, unknown>)[key];
      if (typeof entry !== 'object' || entry === null) continue;
      const groups: Partial<Record<GroupId, Point>> = {};
      for (const group of ['move', 'buttons'] as const) {
        const p = (entry as Record<string, unknown>)[group] as { x?: unknown; y?: unknown } | undefined;
        if (p && isNum(p.x) && isNum(p.y)) groups[group] = { x: clamp01(p.x), y: clamp01(p.y) };
      }
      if (Object.keys(groups).length > 0) positions[key] = groups;
    }
  }
  return Object.freeze({
    style: CONTROL_STYLES.includes(raw.style as ControlStyle) ? (raw.style as ControlStyle) : d.style,
    size: SIZE_PRESETS.includes(raw.size as SizePreset) ? (raw.size as SizePreset) : d.size,
    opacity: isNum(raw.opacity) ? Math.min(1, Math.max(0.3, raw.opacity)) : d.opacity,
    spacing: SPACINGS.includes(raw.spacing as Spacing) ? (raw.spacing as Spacing) : d.spacing,
    mirror: typeof raw.mirror === 'boolean' ? raw.mirror : d.mirror,
    deadZone: isNum(raw.deadZone) ? Math.min(0.5, Math.max(0.1, raw.deadZone)) : d.deadZone,
    positions: Object.freeze(positions),
  });
}

/** A group's stored (or default) normalised centre for one layout. */
export function groupPosition(layout: TouchLayout, key: LayoutKey, group: GroupId): Point {
  return layout.positions[key]?.[group] ?? DEFAULT_POSITION[group];
}

/** The layout with one group moved (normalised, clamped to 0..1). */
export function withPosition(layout: TouchLayout, key: LayoutKey, group: GroupId, at: Point): TouchLayout {
  return Object.freeze({
    ...layout,
    positions: Object.freeze({ ...layout.positions, [key]: Object.freeze({ ...layout.positions[key], [group]: { x: clamp01(at.x), y: clamp01(at.y) } }) }),
  });
}

/** The layout with one orientation's positions back to their defaults. */
export function withoutPositions(layout: TouchLayout, key: LayoutKey): TouchLayout {
  const positions = { ...layout.positions };
  delete positions[key];
  return Object.freeze({ ...layout, positions: Object.freeze(positions) });
}

/** The region inside which a group may sit, minus the safe-area insets that touch it. */
export function usableRegion(region: Rect, insets: Insets, viewport: { width: number; height: number }): Rect {
  const left = region.x < insets.left ? insets.left - region.x : 0;
  const top = region.y < insets.top ? insets.top - region.y : 0;
  const right = region.x + region.width > viewport.width - insets.right ? region.x + region.width - (viewport.width - insets.right) : 0;
  const bottom = region.y + region.height > viewport.height - insets.bottom ? region.y + region.height - (viewport.height - insets.bottom) : 0;
  return { x: region.x + left, y: region.y + top, width: Math.max(0, region.width - left - right), height: Math.max(0, region.height - top - bottom) };
}

/**
 * A group of the given size placed by its normalised centre inside a region,
 * clamped so the whole group stays inside (a region smaller than the group
 * centres it).
 */
export function placeGroup(region: Rect, size: { width: number; height: number }, at: Point): Rect {
  const free = (span: number, length: number) => Math.max(0, span - length);
  const x = region.x + (region.width > size.width ? clamp01(at.x) * free(region.width, size.width) : (region.width - size.width) / 2);
  const y = region.y + (region.height > size.height ? clamp01(at.y) * free(region.height, size.height) : (region.height - size.height) / 2);
  return { x, y, width: size.width, height: size.height };
}

/** The normalised centre that puts a group of `size` with its top-left at `topLeft` (the drag editor's inverse). */
export function normalise(region: Rect, size: { width: number; height: number }, topLeft: Point): Point {
  const fx = region.width - size.width;
  const fy = region.height - size.height;
  return { x: fx > 0 ? clamp01((topLeft.x - region.x) / fx) : 0.5, y: fy > 0 ? clamp01((topLeft.y - region.y) / fy) : 0.5 };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/**
 * Resolve an overlap between a moved group and a fixed one in the same
 * region: push the moved group the shortest way out, then clamp it to the
 * region again. Returns the moved group unchanged when nothing overlaps.
 */
export function separate(moved: Rect, fixed: Rect, region: Rect): Rect {
  if (!overlaps(moved, fixed)) return moved;
  const options: Rect[] = [
    { ...moved, x: fixed.x - moved.width },
    { ...moved, x: fixed.x + fixed.width },
    { ...moved, y: fixed.y - moved.height },
    { ...moved, y: fixed.y + fixed.height },
  ];
  const inside = (r: Rect) => r.x >= region.x - 0.5 && r.y >= region.y - 0.5 && r.x + r.width <= region.x + region.width + 0.5 && r.y + r.height <= region.y + region.height + 0.5;
  const distance = (r: Rect) => Math.abs(r.x - moved.x) + Math.abs(r.y - moved.y);
  const fits = options.filter(inside).sort((a, b) => distance(a) - distance(b));
  return fits[0] ?? moved;
}
