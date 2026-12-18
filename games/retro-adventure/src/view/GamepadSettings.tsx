/**
 * The controller settings (#89, spec §5.5): the selected controller's name and
 * status, one row per action with its buttons ("Change" waits for the next
 * button; Home is refused), the stick's dead zone and a reset. Used on the
 * game's page (the settings sheet) and in the pause menu.
 *
 * Where the Gamepad API is missing (some Android WebViews), it says so and
 * points to touch and the keyboard: nothing else changes.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createInputCore } from '../input/core';
import { attachGamepad, browserGamepadEnv, NO_PAD, type GamepadEnv, type PadStatus } from '../input/gamepad';
import {
  buttonLabel,
  DEFAULT_PAD_BINDINGS,
  HOME_BUTTON,
  MAX_DEAD_ZONE,
  MIN_DEAD_ZONE,
  PAD_ACTION_LABELS,
  PAD_ACTIONS,
  replaceButton,
  samePadBindings,
  unboundPadActions,
  type PadAction,
  type PadBindings,
} from '../input/gamepad-bindings';

export interface GamepadSettingsProps {
  readonly bindings: PadBindings;
  readonly onChange: (bindings: PadBindings) => void;
  readonly deadZone: number;
  readonly onDeadZoneChange: (deadZone: number) => void;
  readonly theme: GameTheme;
  /** The Gamepad environment (tests pass a fake). */
  readonly env?: GamepadEnv;
}

export function padStatusText(status: PadStatus): string {
  if (!status.supported) return "Controllers can't be used here (this browser has no gamepad support). Use touch or the keyboard.";
  if (!status.connected) return 'No controller found. Connect one, then press any button on it.';
  return `Connected: ${status.name ?? 'Controller'}${status.standard ? '' : ' (non-standard layout: buttons may differ from their names)'}`;
}

/** The selected controller's status and readings, watched while mounted. */
export function usePadWatch(env: GamepadEnv, onButton?: (index: number) => void): PadStatus {
  const [status, setStatus] = useState<PadStatus>(NO_PAD);
  const onButtonRef = useRef(onButton);
  onButtonRef.current = onButton;
  useEffect(() => {
    let last = new Set<number>();
    const source = attachGamepad({
      core: createInputCore(),
      env,
      bindings: () => DEFAULT_PAD_BINDINGS,
      deadZone: () => 0.5,
      active: () => false,
      onStatus: setStatus,
      onReading: (reading) => {
        for (const b of reading.buttons) if (!last.has(b)) onButtonRef.current?.(b);
        last = new Set(reading.buttons);
      },
    });
    return () => source.dispose();
  }, [env]);
  return status;
}

export function GamepadSettings({ bindings, onChange, deadZone, onDeadZoneChange, theme, env }: GamepadSettingsProps): ReactElement {
  const [padEnv] = useState(() => env ?? browserGamepadEnv());
  const [capture, setCapture] = useState<PadAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const status = usePadWatch(padEnv, (index) => {
    const action = captureRef.current;
    if (!action) return;
    if (index === HOME_BUTTON) {
      setNotice('Home belongs to the system. Press another button.');
      return;
    }
    const result = replaceButton(bindingsRef.current, action, index);
    if (!result.ok) {
      setNotice(`${buttonLabel(index)} can't be used. Press another button.`);
      return;
    }
    setCapture(null);
    onChange(result.bindings);
    setNotice(
      result.movedFrom
        ? `${buttonLabel(index)} now does "${PAD_ACTION_LABELS[action]}". It no longer does "${PAD_ACTION_LABELS[result.movedFrom]}".`
        : `${PAD_ACTION_LABELS[action]}: ${buttonLabel(index)}.`,
    );
  });
  const c = theme.colors;
  const button = { minHeight: 44, minWidth: 44, padding: '0 12px', borderRadius: 8, border: `1px solid ${c.muted}`, background: c.surface, color: c.text, font: 'inherit', cursor: 'pointer' } as const;
  const unbound = unboundPadActions(bindings);
  const defaults = samePadBindings(bindings, DEFAULT_PAD_BINDINGS) && deadZone === 0.5;

  return (
    <div data-gamepad-settings style={{ display: 'flex', flexDirection: 'column', gap: 12, color: c.text }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>Controller</h3>
      <p role="status" data-pad-status={status.supported ? (status.connected ? 'connected' : 'none') : 'unsupported'} style={{ margin: 0 }}>
        {padStatusText(status)}
      </p>
      {status.supported && (
        <>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <caption style={{ textAlign: 'left', fontWeight: 600, paddingBottom: 8 }}>Controller buttons</caption>
            <thead>
              <tr>
                <th scope="col" style={{ textAlign: 'left', padding: 4 }}>
                  Action
                </th>
                <th scope="col" style={{ textAlign: 'left', padding: 4 }}>
                  Buttons
                </th>
              </tr>
            </thead>
            <tbody>
              {PAD_ACTIONS.map((action) => {
                const waiting = capture === action;
                const names = bindings[action].map(buttonLabel).join(', ') || 'none';
                const stick = action === 'left' || action === 'right' || action === 'down' ? ' (and the left stick)' : '';
                return (
                  <tr key={action} data-pad-action={action} style={{ borderTop: `1px solid ${c.divider}` }}>
                    <th scope="row" style={{ textAlign: 'left', fontWeight: 400, padding: 4 }}>
                      {PAD_ACTION_LABELS[action]}
                    </th>
                    <td style={{ padding: 4 }}>
                      <button
                        type="button"
                        aria-pressed={waiting}
                        aria-label={waiting ? `Press a button on the controller for ${PAD_ACTION_LABELS[action]}` : `${PAD_ACTION_LABELS[action]}: ${names}${stick}. Change`}
                        disabled={!status.connected && !waiting}
                        onClick={() => {
                          setNotice(waiting ? 'Button change cancelled.' : null);
                          setCapture(waiting ? null : action);
                        }}
                        style={{ ...button, borderColor: waiting ? c.primary : c.muted, opacity: !status.connected && !waiting ? 0.6 : 1 }}
                      >
                        {waiting ? 'Press a button…' : `${names}${stick}`}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p role="status" aria-live="polite" data-pad-notice style={{ margin: 0, minHeight: '1.5em' }}>
            {notice ?? ''}
          </p>
          {unbound.length > 0 && (
            <p role="alert" style={{ margin: 0, borderLeft: `4px solid ${c.accent}`, paddingLeft: 8 }}>
              No button: {unbound.map((a) => PAD_ACTION_LABELS[a]).join(', ')}.
            </p>
          )}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span>Stick dead zone: {Math.round(deadZone * 100)}%</span>
            <input
              type="range"
              min={MIN_DEAD_ZONE * 100}
              max={MAX_DEAD_ZONE * 100}
              step={5}
              value={Math.round(deadZone * 100)}
              aria-label="Stick dead zone"
              onChange={(event) => onDeadZoneChange(Number(event.target.value) / 100)}
              style={{ minHeight: 44 }}
            />
          </label>
          <div>
            <button
              type="button"
              disabled={defaults}
              onClick={() => {
                onChange(DEFAULT_PAD_BINDINGS);
                onDeadZoneChange(0.5);
                setCapture(null);
                setNotice('Controller defaults restored.');
              }}
              style={{ ...button, opacity: defaults ? 0.6 : 1 }}
            >
              Reset controller
            </button>
          </div>
        </>
      )}
    </div>
  );
}
