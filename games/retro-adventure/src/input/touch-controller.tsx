/**
 * The on-screen controller (#87, #88; spec §5.3). The movement group (a D-pad,
 * or a floating joystick) sits on one side of the picture, Jump and Action on
 * the other, Time and Pause on top, never over the picture. Real multi-touch
 * through Pointer Events:
 *
 * - every contact is owned by the control it went down on (`pointerId`, with
 *   pointer capture), and is released on pointerup, pointercancel and
 *   lostpointercapture, for that contact only (`touch.ts`);
 * - the D-pad reads 8 directions and follows a drag across its zones; the
 *   floating joystick centres where the thumb lands and gives the same digital
 *   directions past its dead zone (no analog movement);
 * - targets are at least 56 CSS px for Jump and Action at the smallest size,
 *   48 for the rest; `touch-action: none`, no text selection and no context
 *   menu on the controls only: page zoom and the rest of the page are untouched;
 * - the labels follow the hero (Jump, Climb or Block; Action, Grab or
 *   Strike), the action underneath never changes;
 * - a held control is highlighted; an optional short vibration on press.
 *
 * The player's layout (`touch-layout.ts`): size, opacity, spacing, mirror and
 * each group's position in its region, per device class and orientation. In
 * edit mode the two groups are dragged instead of pressed. With the Classic
 * gestures style no movement or action control is drawn (the runtime reads the
 * original screen regions instead), so one touch is never read twice; Time and
 * Pause stay.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';
import type { AdventureAction, HeldAction } from '../runtime/host';
import type { ControlsPlacement } from '../view/viewport';
import type { InputCore } from './core';
import { createTouchTracker, dpadDirections, type TouchTracker } from './touch';
import { DEFAULT_TOUCH_LAYOUT, groupPosition, normalise, placeGroup, SIZE_SCALE, SPACING_PX, withPosition, type GroupId, type LayoutKey, type Point, type Rect, type TouchLayout } from './touch-layout';

export type HeroContext = 'moving' | 'hanging' | 'fighting';

const FIGHTING = /^(engarde|ready|advance|retreat|strike|block|striketoblock|blockedstrike|blocktostrike|guardengarde|stabbed|stabkill|parry)/;
const HANGING = /(hang|climb)/;

/** What the Jump and Action buttons say, from the hero's current action name. */
export function heroContext(action: string | null | undefined): HeroContext {
  if (!action) return 'moving';
  if (FIGHTING.test(action)) return 'fighting';
  if (HANGING.test(action)) return 'hanging';
  return 'moving';
}

export const CONTEXT_LABELS: Readonly<Record<HeroContext, { jump: string; action: string }>> = {
  moving: { jump: 'Jump', action: 'Action' },
  hanging: { jump: 'Climb', action: 'Grab' },
  fighting: { jump: 'Block', action: 'Strike' },
};

export interface TouchControllerProps {
  /** Null until the game has made its input core (the controls show, and do nothing). */
  readonly core: InputCore | null;
  readonly theme: GameTheme;
  /** The stage, placed between the two control groups. */
  readonly children: ReactNode;
  readonly context?: HeroContext;
  /** False while paused or loading: contacts are dropped and nothing is pressed. */
  readonly enabled: boolean;
  /** A short buzz on press (the SDK's `vibrate`, which honours the player's switch). */
  readonly vibrate?: (ms: number) => void;
  readonly layout?: TouchLayout;
  /** The layout's device class and orientation (positions are stored per key). */
  readonly layoutKey?: LayoutKey;
  /** Edit mode: the groups are dragged to a new place instead of pressed. */
  readonly editing?: boolean;
  readonly onLayoutChange?: (layout: TouchLayout) => void;
  /** Hidden (a keyboard or controller is in use): only Time and Pause, and a way back. */
  readonly hidden?: boolean;
  readonly onShow?: () => void;
  /** Beside or below the picture (#188), chosen by `controlsPlacement`; default beside. */
  readonly placement?: ControlsPlacement;
}

/** The space the two control groups take (#188): a column's width beside the picture, the row's height below it. */
export function controlsMetrics(layout: TouchLayout, shown: boolean): { readonly columnWidth: number; readonly rowHeight: number } {
  if (!shown) return { columnWidth: 0, rowHeight: 0 };
  const scale = SIZE_SCALE[layout.size];
  const pad = Math.round(160 * scale);
  const button = Math.max(56, Math.round(72 * scale));
  const gap = SPACING_PX[layout.spacing];
  return { columnWidth: Math.max(pad, button) + 24, rowHeight: Math.max(pad, button * 2 + gap) + 16 };
}

function useTracker(core: InputCore | null): TouchTracker {
  // One tracker for the controller's life, over whichever core is current: the stage
  // inside must never remount (it holds the game's canvas).
  const current = useRef(core);
  current.current = core;
  const tracker = useMemo(
    () =>
      createTouchTracker({
        press: (source, action) => current.current?.press(source, action),
        release: (source, action) => current.current?.release(source, action),
        releaseSource: (source) => current.current?.releaseSource(source),
      }),
    [],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => tracker.onChange(redraw), [tracker]);
  useEffect(() => () => tracker.reset(), [tracker]);
  return tracker;
}

/** The size of an element's box, kept current. */
function useBox(): [(el: HTMLDivElement | null) => void, Rect] {
  const [box, setBox] = useState<Rect>({ x: 0, y: 0, width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = (el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const read = () => setBox((b) => (b.width === el.clientWidth && b.height === el.clientHeight ? b : { x: 0, y: 0, width: el.clientWidth, height: el.clientHeight }));
    read();
    if (typeof ResizeObserver !== 'undefined') {
      observer.current = new ResizeObserver(read);
      observer.current.observe(el);
    }
  };
  return [ref, box];
}

const surface: CSSProperties = { touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' };

export function TouchController({
  core,
  theme,
  children,
  context = 'moving',
  enabled,
  vibrate,
  layout = DEFAULT_TOUCH_LAYOUT,
  layoutKey = 'phone-landscape',
  editing = false,
  onLayoutChange,
  hidden = false,
  onShow,
  placement = 'beside',
}: TouchControllerProps): ReactElement {
  const tracker = useTracker(core);
  const dpad = useRef<HTMLDivElement>(null);
  const [joystick, setJoystick] = useState<Point | null>(null);
  const drag = useRef<{ group: GroupId; pointerId: number; start: Point; origin: Rect } | null>(null);
  const [moveRef, moveRegion] = useBox();
  const [buttonsRef, buttonsRegion] = useBox();
  const c = theme.colors;
  const labels = CONTEXT_LABELS[context];
  const scale = SIZE_SCALE[layout.size];
  const style = layout.style;
  const showGroups = !hidden && style !== 'gestures';
  const live = enabled && !editing;

  useEffect(() => {
    if (!live) {
      tracker.reset();
      setJoystick(null);
    }
  }, [live, tracker]);
  useEffect(() => tracker.reset(), [core, tracker, style, hidden]);

  const held = new Set<HeldAction>();
  for (const actions of tracker.active().values()) for (const a of actions) held.add(a);

  const capture = (event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* a pointer the browser already released */
    }
  };
  const release = (pointerId: number) => {
    tracker.up(pointerId);
    if (joystickPointer.current === pointerId) {
      joystickPointer.current = null;
      setJoystick(null);
    }
  };
  const joystickPointer = useRef<number | null>(null);
  const endHandlers = {
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => release(e.pointerId),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => release(e.pointerId),
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => release(e.pointerId),
  };
  const press = (event: ReactPointerEvent<HTMLElement>, actions: readonly AdventureAction[]) => {
    capture(event);
    if (!live || !core) return;
    tracker.down(event.pointerId, actions);
    if (actions.length > 0) vibrate?.(8);
  };

  // Sizes (CSS px), scaled by the preset.
  const pad = Math.round(160 * scale);
  const arm = Math.max(40, Math.round(48 * scale));
  const button = Math.max(56, Math.round(72 * scale));
  const gap = SPACING_PX[layout.spacing];
  const moveSize = { width: pad, height: pad };
  const buttonsSize = { width: button, height: button * 2 + gap };
  const movePlace = placeGroup(moveRegion, moveSize, groupPosition(layout, layoutKey, 'move'));
  const buttonsPlace = placeGroup(buttonsRegion, buttonsSize, groupPosition(layout, layoutKey, 'buttons'));
  const joystickRadius = pad / 2;

  const dpadAt = (event: ReactPointerEvent<HTMLElement>) => {
    const box = dpad.current?.getBoundingClientRect();
    return box ? dpadDirections(event.clientX, event.clientY, box) : [];
  };
  const stickAt = (event: ReactPointerEvent<HTMLElement>, origin: Point) =>
    dpadDirections(event.clientX, event.clientY, { left: origin.x - joystickRadius, top: origin.y - joystickRadius, width: joystickRadius * 2, height: joystickRadius * 2 }, layout.deadZone);

  // Edit mode: drag a group; its new place is stored normalised in its region.
  const startDrag = (event: ReactPointerEvent<HTMLElement>, group: GroupId) => {
    capture(event);
    drag.current = { group, pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: group === 'move' ? movePlace : buttonsPlace };
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId || !onLayoutChange) return;
    const region = d.group === 'move' ? moveRegion : buttonsRegion;
    const size = d.group === 'move' ? moveSize : buttonsSize;
    const topLeft = { x: d.origin.x + event.clientX - d.start.x, y: d.origin.y + event.clientY - d.start.y };
    onLayoutChange(withPosition(layout, layoutKey, d.group, normalise(region, size, topLeft)));
  };
  const endDrag = () => {
    drag.current = null;
  };
  const dragHandlers = (group: GroupId) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => startDrag(e, group),
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: endDrag,
  });
  const editOutline: CSSProperties = editing ? { outline: `3px dashed ${c.accent}`, outlineOffset: 4, cursor: 'grab' } : {};

  const ring = (on: boolean): CSSProperties => ({
    background: on ? c.primary : 'rgba(255, 255, 255, 0.14)',
    color: on ? c.onPrimary : c.text,
    border: `2px solid ${on ? c.primary : 'rgba(255, 255, 255, 0.45)'}`,
  });
  const round: CSSProperties = { ...surface, width: button, height: button, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', font: 'inherit', fontWeight: 700, fontSize: Math.round(15 * Math.min(scale, 1.1)), padding: 0 };
  const arrow = (dir: HeldAction, glyph: string, place: CSSProperties) => (
    <span aria-hidden data-dpad-arm={dir} style={{ position: 'absolute', width: arm, height: arm, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10, fontSize: Math.round(22 * scale), ...ring(held.has(dir)), ...place }}>
      {glyph}
    </span>
  );
  const groupStyle = (place: Rect): CSSProperties => ({ position: 'absolute', left: place.x, top: place.y, width: place.width, height: place.height, opacity: layout.opacity, ...editOutline });

  const moveGroup =
    style === 'joystick' ? (
      <div
        role="group"
        aria-label={editing ? 'Joystick area: drag to move' : 'Joystick area'}
        data-touch="joystick"
        onContextMenu={(e) => e.preventDefault()}
        {...(editing
          ? dragHandlers('move')
          : {
              onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
                capture(e);
                if (!live || !core || joystickPointer.current !== null) return;
                joystickPointer.current = e.pointerId;
                const origin = { x: e.clientX, y: e.clientY };
                setJoystick(origin);
                tracker.down(e.pointerId, []);
              },
              onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
                if (!live || joystickPointer.current !== e.pointerId || !joystick) return;
                tracker.move(e.pointerId, stickAt(e, joystick));
              },
              ...endHandlers,
            })}
        style={{ ...surface, ...groupStyle(movePlace), borderRadius: 16, border: `2px dashed rgba(255, 255, 255, 0.25)` }}
      >
        {joystick && (
          <span
            aria-hidden
            data-joystick-base
            style={{ position: 'fixed', left: joystick.x - joystickRadius, top: joystick.y - joystickRadius, width: joystickRadius * 2, height: joystickRadius * 2, borderRadius: '50%', border: '2px solid rgba(255, 255, 255, 0.5)', background: 'rgba(255, 255, 255, 0.08)', pointerEvents: 'none' }}
          />
        )}
        {!joystick && (
          <span aria-hidden style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: c.text, fontSize: 13, textAlign: 'center' }}>
            Move
          </span>
        )}
      </div>
    ) : (
      <div
        ref={dpad}
        role="group"
        aria-label={editing ? 'Direction pad: drag to move' : 'Direction pad'}
        data-touch="dpad"
        onContextMenu={(e) => e.preventDefault()}
        {...(editing
          ? dragHandlers('move')
          : {
              onPointerDown: (e: ReactPointerEvent<HTMLElement>) => press(e, dpadAt(e)),
              onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
                if (live && tracker.active().has(e.pointerId)) tracker.move(e.pointerId, dpadAt(e));
              },
              ...endHandlers,
            })}
        style={{ ...surface, ...groupStyle(movePlace), borderRadius: '50%', background: 'rgba(255, 255, 255, 0.06)' }}
      >
        {arrow('up', '▲', { left: (pad - arm) / 2, top: 4 })}
        {arrow('down', '▼', { left: (pad - arm) / 2, bottom: 4 })}
        {arrow('left', '◀', { left: 4, top: (pad - arm) / 2 })}
        {arrow('right', '▶', { right: 4, top: (pad - arm) / 2 })}
      </div>
    );

  const buttonsGroup = (
    <div
      role="group"
      aria-label={editing ? 'Jump and Action: drag to move' : 'Jump and Action'}
      data-touch-group="buttons"
      {...(editing ? dragHandlers('buttons') : {})}
      style={{ ...surface, ...groupStyle(buttonsPlace), display: 'flex', flexDirection: 'column', gap, alignItems: 'center' }}
    >
      <button
        type="button"
        data-touch="jump"
        aria-label={labels.jump}
        aria-pressed={held.has('up')}
        tabIndex={editing ? -1 : 0}
        onContextMenu={(e) => e.preventDefault()}
        {...(editing ? {} : { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => press(e, ['up']), ...endHandlers })}
        style={{ ...round, ...ring(held.has('up')), pointerEvents: editing ? 'none' : 'auto' }}
      >
        {labels.jump}
      </button>
      <button
        type="button"
        data-touch="action"
        aria-label={labels.action}
        aria-pressed={held.has('action')}
        tabIndex={editing ? -1 : 0}
        onContextMenu={(e) => e.preventDefault()}
        {...(editing ? {} : { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => press(e, ['action']), ...endHandlers })}
        style={{ ...round, ...ring(held.has('action')), pointerEvents: editing ? 'none' : 'auto' }}
      >
        {labels.action}
      </button>
    </div>
  );

  // Columns: the movement group's side and the buttons' side, swapped by the mirror.
  const columnWidth = Math.max(pad, button) + 24;
  const column = (area: 'left' | 'right', ref: (el: HTMLDivElement | null) => void, content: ReactNode, name: string): ReactElement => (
    <div
      data-touch-region={name}
      style={{
        gridArea: area,
        alignSelf: 'stretch',
        width: showGroups ? columnWidth : 0,
        minHeight: showGroups ? Math.max(pad, buttonsSize.height) + 16 : 0,
        paddingLeft: area === 'left' ? 'env(safe-area-inset-left)' : undefined,
        paddingRight: area === 'right' ? 'env(safe-area-inset-right)' : undefined,
        paddingBottom: 'env(safe-area-inset-bottom)',
        boxSizing: 'content-box',
      }}
    >
      <div ref={ref} style={{ position: 'relative', width: '100%', height: '100%' }}>
        {showGroups && content}
      </div>
    </div>
  );
  const [moveArea, buttonsArea] = layout.mirror ? (['right', 'left'] as const) : (['left', 'right'] as const);

  const small: CSSProperties = { ...surface, minWidth: 48, minHeight: 48, borderRadius: 8, padding: '0 12px', font: 'inherit', ...ring(false) };
  return (
    <div
      data-touch-controls
      data-touch-style={style}
      data-touch-hidden={hidden ? 'true' : 'false'}
      data-touch-placement={placement}
      className="adventure-touch-layout"
      style={
        placement === 'below'
          ? // Below the picture, Time and Pause sit between the two groups: the picture keeps that row's height.
            { display: 'grid', gridTemplateAreas: '"stage stage stage" "left top right"', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 8, width: '100%' }
          : // Beside the picture, Time and Pause sit at the top of a control column: the picture keeps the full height
            // (above the Jump and Action column, so the D-pad keeps its column's full height).
            {
              display: 'grid',
              gridTemplateAreas: layout.mirror ? '"top stage right" "left stage right"' : '"left stage top" "left stage right"',
              gridTemplateColumns: 'auto minmax(0, 1fr) auto',
              gridTemplateRows: 'auto 1fr',
              alignItems: 'center',
              gap: 8,
              width: '100%',
            }
      }
    >
      {placement === 'below' && <style>{`.adventure-touch-layout > [data-touch-region] { width: auto !important; }`}</style>}
      <div
        style={
          placement === 'below'
            ? { gridArea: 'top', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }
            : { gridArea: 'top', display: 'flex', justifyContent: 'flex-end', gap: 12, paddingTop: 'env(safe-area-inset-top)', paddingRight: 'env(safe-area-inset-right)' }
        }
      >
        {hidden && onShow && (
          <button type="button" data-touch="show" onClick={onShow} style={small}>
            Show touch controls
          </button>
        )}
        <button type="button" data-touch="info" aria-label="Show time left" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => press(e, ['info'])} {...endHandlers} style={small}>
          Time
        </button>
        <button
          type="button"
          data-touch="pause"
          aria-label="Pause"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => press(e, ['pause'])}
          onClick={(e) => {
            // A keyboard or switch user activates it without a pointer.
            if (e.detail === 0 && live) core?.press('touch:menu', 'pause');
          }}
          {...endHandlers}
          style={small}
        >
          Pause
        </button>
      </div>
      {column(moveArea, moveRef, moveGroup, 'move')}
      <div style={{ gridArea: 'stage', minWidth: 0 }}>{children}</div>
      {column(buttonsArea, buttonsRef, buttonsGroup, 'buttons')}
    </div>
  );
}

/** Touch controls are shown by default where the main pointer is coarse (a phone or tablet). */
export function prefersTouchControls(win: Pick<Window, 'matchMedia'> | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  try {
    return Boolean(win?.matchMedia?.('(pointer: coarse)').matches);
  } catch {
    return false;
  }
}
