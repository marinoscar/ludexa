/**
 * The on-screen controller (#87, spec §5.3): a D-pad on the left, Jump and
 * Action on the right, Pause and Time at the top. Real multi-touch through
 * Pointer Events:
 *
 * - every contact is owned by the control it went down on (`pointerId`, with
 *   pointer capture), and is released on pointerup, pointercancel and
 *   lostpointercapture, for that contact only (`touch.ts`);
 * - the D-pad reads 8 directions and follows a drag across its zones;
 * - targets are at least 64 CSS px (Pause and Time 48), separated, with
 *   `touch-action: none`, no text selection and no context menu, on the
 *   controls only: page zoom and the rest of the page are untouched;
 * - the labels follow the hero (Jump, Climb or Block; Action, Grab or
 *   Strike), the action underneath never changes;
 * - a held control is highlighted; an optional short vibration on press, never
 *   while held.
 *
 * The legacy gesture regions stay off while these controls are shown (the
 * runtime's `classicGestures` is false), so one touch is never read twice.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useMemo, useReducer, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';
import type { AdventureAction, HeldAction } from '../runtime/host';
import type { InputCore } from './core';
import { createTouchTracker, dpadDirections, type TouchTracker } from './touch';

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
}

type Release = (pointerId: number) => void;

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

const surface: CSSProperties = { touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' };

export function TouchController({ core, theme, children, context = 'moving', enabled, vibrate }: TouchControllerProps): ReactElement {
  const tracker = useTracker(core);
  const dpad = useRef<HTMLDivElement>(null);
  const c = theme.colors;
  const labels = CONTEXT_LABELS[context];

  useEffect(() => {
    if (!enabled) tracker.reset();
  }, [enabled, tracker]);
  useEffect(() => tracker.reset(), [core, tracker]);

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
  const release: Release = (pointerId) => tracker.up(pointerId);
  const endHandlers = {
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => release(e.pointerId),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => release(e.pointerId),
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => release(e.pointerId),
  };
  const press = (event: ReactPointerEvent<HTMLElement>, actions: readonly AdventureAction[]) => {
    capture(event);
    if (!enabled || !core) return;
    tracker.down(event.pointerId, actions);
    if (actions.length > 0) vibrate?.(8);
  };

  const dpadAt = (event: ReactPointerEvent<HTMLElement>) => {
    const box = dpad.current?.getBoundingClientRect();
    return box ? dpadDirections(event.clientX, event.clientY, box) : [];
  };

  const ring = (on: boolean): CSSProperties => ({
    background: on ? c.primary : 'rgba(255, 255, 255, 0.14)',
    color: on ? c.onPrimary : c.text,
    border: `2px solid ${on ? c.primary : 'rgba(255, 255, 255, 0.45)'}`,
  });
  const round: CSSProperties = { ...surface, width: 72, height: 72, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', font: 'inherit', fontWeight: 700, fontSize: 15, padding: 0 };
  const arrow = (dir: HeldAction, glyph: string, place: CSSProperties) => (
    <span aria-hidden data-dpad-arm={dir} style={{ position: 'absolute', width: 48, height: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10, fontSize: 22, ...ring(held.has(dir)), ...place }}>
      {glyph}
    </span>
  );

  return (
    <div data-touch-controls style={{ display: 'grid', gridTemplateAreas: '"top top top" "left stage right"', gridTemplateColumns: 'auto minmax(0, 1fr) auto', alignItems: 'center', gap: 8, width: '100%' }} className="adventure-touch-layout">
      <style>{`
        @media (orientation: portrait) {
          .adventure-touch-layout { grid-template-areas: "top top" "stage stage" "left right" !important; grid-template-columns: 1fr 1fr !important; }
        }
      `}</style>
      <div style={{ gridArea: 'top', display: 'flex', justifyContent: 'flex-end', gap: 12, paddingTop: 'env(safe-area-inset-top)', paddingRight: 'env(safe-area-inset-right)' }}>
        <button
          type="button"
          data-touch="info"
          aria-label="Show time left"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => press(e, ['info'])}
          {...endHandlers}
          style={{ ...surface, minWidth: 48, minHeight: 48, borderRadius: 8, padding: '0 12px', font: 'inherit', ...ring(false) }}
        >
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
            if (e.detail === 0 && enabled) core?.press('touch:menu', 'pause');
          }}
          {...endHandlers}
          style={{ ...surface, minWidth: 48, minHeight: 48, borderRadius: 8, padding: '0 12px', font: 'inherit', ...ring(false) }}
        >
          Pause
        </button>
      </div>
      <div style={{ gridArea: 'left', paddingLeft: 'max(8px, env(safe-area-inset-left))', paddingBottom: 'env(safe-area-inset-bottom)', justifySelf: 'start' }}>
        <div
          ref={dpad}
          role="group"
          aria-label="Direction pad"
          data-touch="dpad"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => press(e, dpadAt(e))}
          onPointerMove={(e) => {
            if (enabled && tracker.active().has(e.pointerId)) tracker.move(e.pointerId, dpadAt(e));
          }}
          {...endHandlers}
          style={{ ...surface, position: 'relative', width: 160, height: 160, borderRadius: '50%', background: 'rgba(255, 255, 255, 0.06)' }}
        >
          {arrow('up', '▲', { left: 56, top: 4 })}
          {arrow('down', '▼', { left: 56, bottom: 4 })}
          {arrow('left', '◀', { left: 4, top: 56 })}
          {arrow('right', '▶', { right: 4, top: 56 })}
        </div>
      </div>
      <div style={{ gridArea: 'stage', minWidth: 0 }}>{children}</div>
      <div style={{ gridArea: 'right', display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'center', paddingRight: 'max(8px, env(safe-area-inset-right))', paddingBottom: 'env(safe-area-inset-bottom)', justifySelf: 'end' }}>
        <button type="button" data-touch="jump" aria-label={labels.jump} aria-pressed={held.has('up')} onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => press(e, ['up'])} {...endHandlers} style={{ ...round, ...ring(held.has('up')) }}>
          {labels.jump}
        </button>
        <button type="button" data-touch="action" aria-label={labels.action} aria-pressed={held.has('action')} onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => press(e, ['action'])} {...endHandlers} style={{ ...round, ...ring(held.has('action')) }}>
          {labels.action}
        </button>
      </div>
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
