/**
 * The keyboard controls editor (#86): one row per action with its keys.
 * Used on the game's page (the settings sheet) and in the pause menu.
 *
 * - "Change" waits for the next key (Esc cancels; Tab, modifiers and system
 *   keys are refused with a message).
 * - A key already on another action moves here, and a warning says which action
 *   lost it; an action left with no key is listed as a warning too.
 * - "Use W A S D too" adds the letters as second keys for the directions.
 * - "Reset to classic keys" puts back the arrows and Shift.
 * - Labels follow the player's keyboard layout (`key-labels.ts`).
 *
 * Every control is a native button or checkbox, at least 44 px tall, and the
 * whole editor works from the keyboard alone.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import {
  ACTION_LABELS,
  assignKey,
  BINDABLE_ACTIONS,
  CLASSIC_BINDINGS,
  clearKey,
  FIXED_ACTIONS,
  hasWasd,
  isReservedCode,
  MAX_KEYS_PER_ACTION,
  sameBindings,
  unboundActions,
  withoutWasd,
  withWasd,
  type KeyBindings,
} from '../input/bindings';
import { keyLabel, loadLayoutMap, type LayoutMap } from '../input/key-labels';
import type { AdventureAction } from '../runtime/host';

export interface ControlsEditorProps {
  readonly bindings: KeyBindings;
  readonly onChange: (bindings: KeyBindings) => void;
  readonly theme: GameTheme;
}

interface Capture {
  readonly action: AdventureAction;
  readonly slot: number;
}

/** The player's layout map, loaded once per mount (null where the browser has none). */
export function useLayoutMap(): LayoutMap | null {
  const [layout, setLayout] = useState<LayoutMap | null>(null);
  useEffect(() => {
    let live = true;
    void loadLayoutMap().then((map) => {
      if (live) setLayout(map);
    });
    return () => {
      live = false;
    };
  }, []);
  return layout;
}

export function ControlsEditor({ bindings, onChange, theme }: ControlsEditorProps): ReactElement {
  const layout = useLayoutMap();
  const [capture, setCapture] = useState<Capture | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const captureButton = useRef<HTMLButtonElement | null>(null);
  const c = theme.colors;
  const label = (code: string) => keyLabel(code, layout);

  useEffect(() => {
    if (capture) captureButton.current?.focus();
  }, [capture]);

  const onCaptureKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!capture) return;
    // Every key while waiting is the editor's: it never reaches the game, the sheet or the page.
    event.preventDefault();
    event.stopPropagation();
    const { code } = event.nativeEvent;
    if (code === 'Escape') {
      setCapture(null);
      setNotice('Key change cancelled.');
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || isReservedCode(code)) {
      setNotice(`${label(code)} can't be used: it belongs to the browser or the system. Press another key, or Esc to cancel.`);
      return;
    }
    const result = assignKey(bindings, capture.action, capture.slot, code);
    if (!result.ok) {
      setNotice(`${label(code)} can't be used. Press another key, or Esc to cancel.`);
      return;
    }
    setCapture(null);
    onChange(result.bindings);
    const lost = result.movedFrom;
    setNotice(
      lost
        ? `${label(code)} now does "${ACTION_LABELS[capture.action]}". It no longer does "${ACTION_LABELS[lost]}".`
        : `${ACTION_LABELS[capture.action]}: ${label(code)}.`,
    );
  };

  const unbound = unboundActions(bindings);
  const wasd = hasWasd(bindings);
  const classic = sameBindings(bindings, CLASSIC_BINDINGS);
  const button = {
    minHeight: 44,
    minWidth: 44,
    padding: '0 12px',
    borderRadius: 8,
    border: `1px solid ${c.muted}`,
    background: c.surface,
    color: c.text,
    font: 'inherit',
    cursor: 'pointer',
  } as const;

  return (
    <div data-controls-editor style={{ display: 'flex', flexDirection: 'column', gap: 12, color: c.text }}>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <caption style={{ textAlign: 'left', fontWeight: 600, paddingBottom: 8 }}>Keyboard</caption>
        <thead>
          <tr>
            <th scope="col" style={{ textAlign: 'left', padding: 4 }}>
              Action
            </th>
            <th scope="col" style={{ textAlign: 'left', padding: 4 }}>
              Keys
            </th>
          </tr>
        </thead>
        <tbody>
          {BINDABLE_ACTIONS.map((action) => {
            const keys = bindings[action];
            const fixed = FIXED_ACTIONS.has(action);
            const slots = fixed ? keys.length : Math.min(keys.length + 1, MAX_KEYS_PER_ACTION);
            return (
              <tr key={action} data-action={action} style={{ borderTop: `1px solid ${c.divider}` }}>
                <th scope="row" style={{ textAlign: 'left', fontWeight: 400, padding: 4 }}>
                  {ACTION_LABELS[action]}
                </th>
                <td style={{ padding: 4 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    {fixed && <span data-key={keys[0]}>{label(keys[0] ?? 'Escape')} (always)</span>}
                    {!fixed &&
                      Array.from({ length: slots }, (_, slot) => {
                        const code = keys[slot];
                        const waiting = capture?.action === action && capture.slot === slot;
                        const name = code ? label(code) : 'none';
                        return (
                          <span key={slot} style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              type="button"
                              ref={waiting ? captureButton : undefined}
                              data-key={code ?? ''}
                              aria-label={waiting ? `Press a key for ${ACTION_LABELS[action]}, or Esc to cancel` : `${ACTION_LABELS[action]}, key ${slot + 1}: ${name}. Change`}
                              aria-pressed={waiting}
                              onClick={() => {
                                setNotice(null);
                                setCapture(waiting ? null : { action, slot });
                              }}
                              onKeyDown={waiting ? onCaptureKey : undefined}
                              onBlur={() => {
                                if (waiting) setCapture(null);
                              }}
                              style={{ ...button, borderColor: waiting ? c.primary : c.muted, outlineOffset: 2 }}
                            >
                              {waiting ? 'Press a key…' : code ? name : 'Add key'}
                            </button>
                            {code && keys.length > 1 && (
                              <button
                                type="button"
                                aria-label={`Remove ${name} from ${ACTION_LABELS[action]}`}
                                onClick={() => {
                                  onChange(clearKey(bindings, action, slot));
                                  setNotice(`${name} removed from "${ACTION_LABELS[action]}".`);
                                }}
                                style={{ ...button, padding: 0 }}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        );
                      })}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p role="status" aria-live="polite" data-controls-notice style={{ margin: 0, minHeight: '1.5em' }}>
        {notice ?? ''}
      </p>
      {unbound.length > 0 && (
        <p role="alert" data-controls-unbound style={{ margin: 0, color: c.text, borderLeft: `4px solid ${c.accent}`, paddingLeft: 8 }}>
          No key: {unbound.map((a) => ACTION_LABELS[a]).join(', ')}.
        </p>
      )}
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44 }}>
        <input
          type="checkbox"
          checked={wasd}
          onChange={(event) => {
            onChange(event.target.checked ? withWasd(bindings) : withoutWasd(bindings));
            setNotice(event.target.checked ? 'W A S D move the hero too.' : 'W A S D removed.');
          }}
          style={{ width: 20, height: 20 }}
        />
        Use {['KeyW', 'KeyA', 'KeyS', 'KeyD'].map(label).join(' ')} too
      </label>
      <div>
        <button
          type="button"
          disabled={classic}
          onClick={() => {
            onChange(CLASSIC_BINDINGS);
            setNotice('Classic keys restored.');
          }}
          style={{ ...button, opacity: classic ? 0.6 : 1 }}
        >
          Reset to classic keys
        </button>
      </div>
    </div>
  );
}
