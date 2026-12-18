/**
 * The pause menu (#86; #89 adds the controller settings and controller
 * navigation; #93 adds save, restart and the rest of the settings).
 * It covers the stage, takes focus on Resume when it opens, keeps Tab inside
 * itself, and Esc resumes (unless the controls editor is waiting for a key,
 * which keeps Esc to cancel). Nothing here reaches the game while it is open:
 * the keyboard source only acts while the game is playing.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import type { KeyBindings } from '../input/bindings';
import { ControlsEditor } from './ControlsEditor';
import { GamepadSettings, type GamepadSettingsProps } from './GamepadSettings';
import { TouchSettings, type TouchSettingsProps } from './TouchSettings';

export interface PauseMenuProps {
  readonly theme: GameTheme;
  readonly bindings: KeyBindings;
  readonly onBindingsChange: (bindings: KeyBindings) => void;
  readonly onResume: () => void;
  readonly onExit?: () => void;
  /** On a touch device: the touch settings, and the way into the drag-to-place editor. */
  readonly touch?: Omit<TouchSettingsProps, 'theme'> & { readonly onMoveControls?: () => void };
  /** The controller settings (#89). */
  readonly gamepad?: Omit<GamepadSettingsProps, 'theme'>;
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function PauseMenu({ theme, bindings, onBindingsChange, onResume, onExit, touch, gamepad }: PauseMenuProps): ReactElement {
  const resume = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [controls, setControls] = useState(false);
  const c = theme.colors;

  useEffect(() => {
    resume.current?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onResume();
      return;
    }
    if (event.key !== 'Tab' || !root.current) return;
    const items = [...root.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const button = { minHeight: 48, padding: '0 20px', borderRadius: 8, border: `1px solid ${c.muted}`, background: c.surface, color: c.text, font: 'inherit', cursor: 'pointer' } as const;
  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-labelledby="adventure-pause-heading"
      data-pause-menu
      onKeyDown={onKeyDown}
      style={{ position: 'absolute', inset: 0, background: 'rgba(0, 0, 0, 0.78)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflow: 'auto', padding: 12, boxSizing: 'border-box' }}
    >
      <div style={{ background: c.raised, color: c.text, borderRadius: 12, padding: 16, width: 'min(560px, 100%)', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 id="adventure-pause-heading" style={{ margin: 0, fontSize: 20 }}>
          Paused
        </h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button ref={resume} type="button" onClick={onResume} style={{ ...button, background: c.primary, color: c.onPrimary, border: 0 }}>
            Resume
          </button>
          <button type="button" aria-expanded={controls} aria-controls="adventure-pause-controls" onClick={() => setControls((open) => !open)} style={button}>
            Controls
          </button>
          {touch?.onMoveControls && (
            <button type="button" onClick={touch.onMoveControls} style={button}>
              Move touch controls
            </button>
          )}
          {onExit && (
            <button type="button" onClick={onExit} style={button}>
              Back to library
            </button>
          )}
        </div>
        <div id="adventure-pause-controls" hidden={!controls}>
          {controls && touch && <TouchSettings layout={touch.layout} onChange={touch.onChange} physical={touch.physical} onPhysicalChange={touch.onPhysicalChange} theme={theme} />}
          {controls && <ControlsEditor bindings={bindings} onChange={onBindingsChange} theme={theme} />}
          {controls && gamepad && <GamepadSettings {...gamepad} theme={theme} />}
        </div>
      </div>
    </div>
  );
}
