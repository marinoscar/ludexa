/**
 * Help (#95): how to play on this device, generated from the player's own
 * bindings, so a remap shows here at once, and the game's limits said plainly.
 * Shown in the pause menu (play is paused while it is open) and in the
 * settings sheet as "How to play". Nothing here is a picture of the original
 * game: the diagram is a table of moves and controls.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useState, type ReactElement } from 'react';
import type { KeyBindings } from '../input/bindings';
import { GUIDE_DEVICES, GUIDE_LIMITS, guideRows, type GuideDevice } from '../input/controls-guide';
import type { PadBindings } from '../input/gamepad-bindings';
import { keyLabel, type LayoutMap } from '../input/key-labels';

export interface HelpPanelProps {
  readonly theme: GameTheme;
  readonly keys: KeyBindings;
  readonly pad: PadBindings;
  readonly layout?: LayoutMap | null;
  /** The device in use; the player can look at the others. */
  readonly device: GuideDevice;
  /** Heading level text; the pause menu says "Help", the settings sheet "How to play". */
  readonly title?: string;
}

/** The device most likely in use: a connected controller, else touch on a coarse pointer, else the keyboard. */
export function guessDevice(win: (Window & typeof globalThis) | undefined = typeof window === 'undefined' ? undefined : window, touch?: boolean): GuideDevice {
  try {
    const pads = win?.navigator.getGamepads?.() ?? [];
    if ([...pads].some((p) => p !== null && p.connected)) return 'gamepad';
  } catch {
    /* no controller access */
  }
  const coarse = touch ?? Boolean(win?.matchMedia?.('(pointer: coarse)').matches);
  return coarse ? 'touch' : 'keyboard';
}

export function HelpPanel({ theme, keys, pad, layout, device, title = 'Help' }: HelpPanelProps): ReactElement {
  const [shown, setShown] = useState<GuideDevice>(device);
  const c = theme.colors;
  const rows = guideRows(shown, { keys, pad, keyLabel: (code) => keyLabel(code, layout) });
  const cell = { padding: '6px 8px', borderTop: `1px solid ${c.divider}`, textAlign: 'left', verticalAlign: 'top' } as const;
  return (
    <section aria-labelledby="adventure-help-heading" data-help>
      <h3 id="adventure-help-heading" style={{ margin: '0 0 8px', fontSize: 17 }}>
        {title}
      </h3>
      <div role="group" aria-label="Show the controls for" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        {GUIDE_DEVICES.map((d) => (
          <button
            key={d.id}
            type="button"
            aria-pressed={shown === d.id}
            onClick={() => setShown(d.id)}
            style={{ minHeight: 44, padding: '0 14px', borderRadius: 8, border: `1px solid ${c.muted}`, background: shown === d.id ? c.primary : c.surface, color: shown === d.id ? c.onPrimary : c.text, font: 'inherit' }}
          >
            {d.label}
            {d.id === device ? ' (in use)' : ''}
          </button>
        ))}
      </div>
      <table data-controls-diagram={shown} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
        <caption style={{ textAlign: 'left', color: c.muted, paddingBottom: 4 }}>Moves on {GUIDE_DEVICES.find((d) => d.id === shown)?.label.toLowerCase()}</caption>
        <thead>
          <tr>
            <th scope="col" style={cell}>
              Move
            </th>
            <th scope="col" style={cell}>
              How
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.move} data-move={r.move}>
              <th scope="row" style={{ ...cell, fontWeight: 600 }}>
                {r.move}
              </th>
              <td style={cell}>{r.how}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4 style={{ margin: '12px 0 4px', fontSize: 15 }}>Good to know</h4>
      <ul data-help-limits style={{ margin: 0, paddingLeft: 20, color: c.text }}>
        {GUIDE_LIMITS.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
