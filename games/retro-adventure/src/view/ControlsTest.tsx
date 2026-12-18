/**
 * The controls test (#89, spec §5.3 "calibration/test page"): every action
 * lights up while it is held, from the keyboard (on the test area) and the
 * controller at once, with the device that sent the last input and the left
 * stick against its dead zone. It runs its own input core: nothing reaches a
 * campaign, and none needs to be started.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { KeyBindings } from '../input/bindings';
import { createInputCore, isEdgeAction, type InputCore } from '../input/core';
import { attachGamepad, browserGamepadEnv, NO_PAD, type GamepadEnv, type PadStatus } from '../input/gamepad';
import type { PadBindings } from '../input/gamepad-bindings';
import { attachKeyboard } from '../input/keyboard';
import type { AdventureAction } from '../runtime/host';
import { padStatusText } from './GamepadSettings';

export interface ControlsTestProps {
  readonly keys: KeyBindings;
  readonly pad: PadBindings;
  readonly deadZone: number;
  readonly theme: GameTheme;
  readonly env?: GamepadEnv;
}

const SHOWN: ReadonlyArray<readonly [AdventureAction, string]> = [
  ['left', 'Left'],
  ['right', 'Right'],
  ['up', 'Jump / climb'],
  ['down', 'Crouch'],
  ['action', 'Action'],
  ['info', 'Time'],
  ['continue', 'Continue'],
  ['pause', 'Pause'],
];
const EDGE_FLASH_MS = 400;

/** The core, with the source of every press reported (to show the active device). */
function tracked(core: InputCore, onSource: (source: string) => void): InputCore {
  return { ...core, press: (source, action) => (onSource(source), core.press(source, action)) } as InputCore;
}

export function ControlsTest({ keys, pad, deadZone, theme, env }: ControlsTestProps): ReactElement {
  const area = useRef<HTMLDivElement>(null);
  const [padEnv] = useState(() => env ?? browserGamepadEnv());
  const [lit, setLit] = useState<ReadonlySet<AdventureAction>>(new Set());
  const [device, setDevice] = useState<string | null>(null);
  const [status, setStatus] = useState<PadStatus>(NO_PAD);
  const [stick, setStick] = useState<readonly [number, number]>([0, 0]);
  const latest = useRef({ keys, pad, deadZone });
  latest.current = { keys, pad, deadZone };

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const core = createInputCore();
    const flashes = new Map<AdventureAction, number>();
    const input = tracked(core, (source) => setDevice(source));
    const detachKeys = attachKeyboard({ surface: el, core: input, bindings: () => latest.current.keys, active: () => true });
    const source = attachGamepad({
      core: input,
      env: padEnv,
      bindings: () => latest.current.pad,
      deadZone: () => latest.current.deadZone,
      active: () => true,
      onStatus: setStatus,
      onReading: (_reading, p) => setStick([p.axes[0] ?? 0, p.axes[1] ?? 0]),
    });
    let frame = 0;
    const tick = () => {
      const f = core.beginTick();
      const now = performance.now();
      // One-shot actions (time, continue, pause) flash briefly; held ones show exactly what the game sees.
      for (const a of f.pressed) if (isEdgeAction(a)) flashes.set(a, now);
      const next = new Set<AdventureAction>(f.held);
      for (const [a, at] of flashes) if (now - at < EDGE_FLASH_MS) next.add(a);
      setLit((prev) => (prev.size === next.size && [...next].every((a) => prev.has(a)) ? prev : next));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      detachKeys();
      source.dispose();
    };
  }, [padEnv]);

  const c = theme.colors;
  const deviceText = device === 'keyboard' ? 'Keyboard' : device === 'gamepad' ? (status.name ?? 'Controller') : 'Nothing yet';
  const dot = (value: number) => `${50 + Math.max(-1, Math.min(1, value)) * 45}%`;
  return (
    <div data-controls-test style={{ display: 'flex', flexDirection: 'column', gap: 12, color: c.text }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>Test controls</h3>
      <div
        ref={area}
        tabIndex={0}
        role="application"
        aria-roledescription="controls test"
        aria-label="Controls test area. Press keys here, or use the controller."
        data-controls-test-area
        style={{ border: `2px dashed ${c.muted}`, borderRadius: 8, padding: 12, outlineOffset: 2 }}
      >
        <p style={{ margin: '0 0 8px' }}>Select this box and press keys, or use the controller. Nothing here moves the game.</p>
        <ul aria-label="Actions" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {SHOWN.map(([action, label]) => {
            const on = lit.has(action);
            return (
              <li
                key={action}
                data-test-action={action}
                data-on={on ? 'true' : 'false'}
                aria-label={`${label}: ${on ? 'pressed' : 'not pressed'}`}
                style={{ minWidth: 88, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8, padding: '0 8px', border: `2px solid ${on ? c.primary : c.muted}`, background: on ? c.primary : 'transparent', color: on ? c.onPrimary : c.text, fontWeight: on ? 700 : 400 }}
              >
                {label}
              </li>
            );
          })}
        </ul>
      </div>
      <p data-test-device style={{ margin: 0 }}>
        Last input: {deviceText}
      </p>
      <p style={{ margin: 0 }}>{padStatusText(status)}</p>
      {status.connected && (
        <div aria-label={`Left stick: x ${stick[0].toFixed(2)}, y ${stick[1].toFixed(2)}; dead zone ${Math.round(deadZone * 100)}%`} role="img" style={{ position: 'relative', width: 96, height: 96, borderRadius: '50%', border: `2px solid ${c.muted}` }}>
          <span aria-hidden style={{ position: 'absolute', left: `${50 - deadZone * 45}%`, top: `${50 - deadZone * 45}%`, width: `${deadZone * 90}%`, height: `${deadZone * 90}%`, borderRadius: '50%', border: `1px dashed ${c.muted}` }} />
          <span aria-hidden style={{ position: 'absolute', left: dot(stick[0]), top: dot(stick[1]), width: 12, height: 12, marginLeft: -6, marginTop: -6, borderRadius: '50%', background: c.primary }} />
        </div>
      )}
    </div>
  );
}
