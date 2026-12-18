/**
 * The game's settings sheet on its page (#86): the keyboard controls, stored
 * per profile under `game.retro-adventure.keyboard.bindings`, and the touch
 * controls (#88, `touch.layout`, `touch.physicalInput`), the controller (#89,
 * `gamepad.bindings`, `gamepad.deadZone`) and the controls test, which needs no
 * campaign; the modes (#90: Relaxed's guard strength, Practice's level).
 * #93 adds sound and display (`sound.*`, `display.*`); #95 How to play; #96 your game files.
 */
import type { GameSettingsViewProps } from '@ludexa/game-sdk';
import { useState, type ReactElement } from 'react';
import { BINDINGS_SETTING, parseBindings, serializeBindings, type KeyBindings } from '../input/bindings';
import { parseTouchLayout, TOUCH_LAYOUT_SETTING, type TouchLayout } from '../input/touch-layout';
import { ControlsEditor } from './ControlsEditor';
import { ControlsTest } from './ControlsTest';
import { GamepadSettings } from './GamepadSettings';
import { GameFilesSettings } from './GameFilesSettings';
import { guessDevice, HelpPanel } from './HelpPanel';
import { useLayoutMap } from './ControlsEditor';
import { ModeSettings } from './ModeSettings';
import { SoundDisplaySettings } from './SoundDisplaySettings';
import { usePresentation } from './usePresentation';
import { usePadSettings } from './usePadSettings';
import { parsePhysicalChoice, PHYSICAL_INPUT_SETTING, TouchSettings, type PhysicalInputChoice } from './TouchSettings';

export function readBindings(settings: GameSettingsViewProps['settings']): KeyBindings {
  return parseBindings(settings.get<unknown>(BINDINGS_SETTING, null));
}

export function AdventureSettingsView({ settings, theme, manifest, onClose }: GameSettingsViewProps): ReactElement {
  const [bindings, setBindings] = useState(() => readBindings(settings));
  const [touch, setTouch] = useState(() => parseTouchLayout(settings.get<unknown>(TOUCH_LAYOUT_SETTING, null)));
  const [physical, setPhysical] = useState(() => parsePhysicalChoice(settings.get<unknown>(PHYSICAL_INPUT_SETTING, null)));
  const changeTouch = (next: TouchLayout) => {
    setTouch(next);
    void settings.set(TOUCH_LAYOUT_SETTING, next);
  };
  const changePhysical = (next: PhysicalInputChoice) => {
    setPhysical(next);
    void settings.set(PHYSICAL_INPUT_SETTING, next);
  };
  const pad = usePadSettings(settings);
  const pres = usePresentation(settings);
  const [testing, setTesting] = useState(false);
  const layout = useLayoutMap();
  const [device] = useState(() => guessDevice());
  const c = theme.colors;
  const change = (next: KeyBindings) => {
    setBindings(next);
    void settings.set(BINDINGS_SETTING, serializeBindings(next));
  };
  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-labelledby="adventure-settings-heading"
      style={{ background: c.raised, color: c.text, borderRadius: 12, padding: 16, width: 'min(560px, 100%)', maxHeight: '100%', overflow: 'auto', boxSizing: 'border-box' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h2 id="adventure-settings-heading" style={{ margin: 0, fontSize: 20 }}>
          {manifest.name} settings
        </h2>
        <button type="button" onClick={onClose} style={{ minHeight: 44, padding: '0 16px', borderRadius: 8, border: 0, background: c.primary, color: c.onPrimary, font: 'inherit' }}>
          Close
        </button>
      </div>
      <GameFilesSettings theme={theme} />
      <hr style={{ border: 0, borderTop: `1px solid ${c.divider}`, margin: '16px 0' }} />
      <HelpPanel theme={theme} keys={bindings} pad={pad.bindings} layout={layout} device={device} title="How to play" />
      <hr style={{ border: 0, borderTop: `1px solid ${c.divider}`, margin: '16px 0' }} />
      <ControlsEditor bindings={bindings} onChange={change} theme={theme} />
      <hr style={{ border: 0, borderTop: `1px solid ${c.divider}`, margin: '16px 0' }} />
      <TouchSettings layout={touch} onChange={changeTouch} physical={physical} onPhysicalChange={changePhysical} theme={theme} />
      <hr style={{ border: 0, borderTop: `1px solid ${c.divider}`, margin: '16px 0' }} />
      <GamepadSettings bindings={pad.bindings} onChange={pad.setBindings} deadZone={pad.deadZone} onDeadZoneChange={pad.setDeadZone} theme={theme} />
      <hr style={{ border: 0, borderTop: `1px solid ${c.divider}`, margin: '16px 0' }} />
      <button
        type="button"
        aria-expanded={testing}
        aria-controls="adventure-controls-test"
        onClick={() => setTesting((open) => !open)}
        style={{ minHeight: 44, padding: '0 16px', borderRadius: 8, border: `1px solid ${c.muted}`, background: c.surface, color: c.text, font: 'inherit' }}
      >
        {testing ? 'Close the controls test' : 'Test controls'}
      </button>
      <div id="adventure-controls-test" hidden={!testing} style={{ marginTop: 12 }}>
        {testing && <ControlsTest keys={bindings} pad={pad.bindings} deadZone={pad.deadZone} theme={theme} />}
      </div>
      <hr style={{ border: 0, borderTop: `1px solid ${c.divider}`, margin: '16px 0' }} />
      <ModeSettings settings={settings} theme={theme} />
      <hr style={{ border: 0, borderTop: `1px solid ${c.divider}`, margin: '16px 0' }} />
      <SoundDisplaySettings value={pres.value} onChange={pres.change} deviceReducedMotion={pres.deviceReducedMotion} theme={theme} />
    </section>
  );
}

export default AdventureSettingsView;
