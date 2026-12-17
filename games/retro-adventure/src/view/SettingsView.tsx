/**
 * The game's settings sheet on its page (#86): the keyboard controls, stored
 * per profile under `game.retro-adventure.keyboard.bindings`. Later issues add
 * touch (#88), gamepad (#89), sound and display (#93) sections here.
 */
import type { GameSettingsViewProps } from '@ludexa/game-sdk';
import { useState, type ReactElement } from 'react';
import { BINDINGS_SETTING, parseBindings, serializeBindings, type KeyBindings } from '../input/bindings';
import { ControlsEditor } from './ControlsEditor';

export function readBindings(settings: GameSettingsViewProps['settings']): KeyBindings {
  return parseBindings(settings.get<unknown>(BINDINGS_SETTING, null));
}

export function AdventureSettingsView({ settings, theme, manifest, onClose }: GameSettingsViewProps): ReactElement {
  const [bindings, setBindings] = useState(() => readBindings(settings));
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
          {manifest.name} controls
        </h2>
        <button type="button" onClick={onClose} style={{ minHeight: 44, padding: '0 16px', borderRadius: 8, border: 0, background: c.primary, color: c.onPrimary, font: 'inherit' }}>
          Close
        </button>
      </div>
      <ControlsEditor bindings={bindings} onChange={change} theme={theme} />
    </section>
  );
}

export default AdventureSettingsView;
