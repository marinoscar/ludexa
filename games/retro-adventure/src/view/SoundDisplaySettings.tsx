/**
 * Sound and display (#93): music and effects volumes (independent), the game's
 * own mute (Ludexa's Sound switch also mutes it), reduced flashing (on by
 * default when the device asks for reduced motion), the level and time line,
 * and the optional retro screen lines. In the settings sheet and the pause menu.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import type { ReactElement } from 'react';
import type { Presentation } from './presentation';

export interface SoundDisplaySettingsProps {
  readonly value: Presentation;
  readonly onChange: (change: Partial<Omit<Presentation, 'ludexaMuted'>>) => void;
  /** The device asks for reduced motion (the default of reduced flashing). */
  readonly deviceReducedMotion: boolean;
  readonly theme: GameTheme;
}

export function SoundDisplaySettings({ value, onChange, deviceReducedMotion, theme }: SoundDisplaySettingsProps): ReactElement {
  const c = theme.colors;
  const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 44 } as const;
  const silent = value.muted || value.ludexaMuted;
  const flashing = value.reducedFlashing ?? deviceReducedMotion;
  return (
    <section aria-labelledby="adventure-sound-heading" data-sound-display-settings>
      <h3 id="adventure-sound-heading" style={{ fontSize: 16, margin: '0 0 8px' }}>
        Sound and display
      </h3>
      <label style={row}>
        <span id="adventure-music-label" style={{ flex: 1, minWidth: 140 }}>
          Music volume
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={value.music}
          aria-labelledby="adventure-music-label"
          disabled={silent}
          aria-valuetext={`${value.music}%`}
          onChange={(event) => onChange({ music: Number(event.target.value) })}
          style={{ flex: 2, minWidth: 140, accentColor: c.primary }}
        />
        <output style={{ minWidth: 44, textAlign: 'right' }}>{value.music}%</output>
      </label>
      <label style={row}>
        <span id="adventure-effects-label" style={{ flex: 1, minWidth: 140 }}>
          Effects volume
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={value.effects}
          aria-labelledby="adventure-effects-label"
          disabled={silent}
          aria-valuetext={`${value.effects}%`}
          onChange={(event) => onChange({ effects: Number(event.target.value) })}
          style={{ flex: 2, minWidth: 140, accentColor: c.primary }}
        />
        <output style={{ minWidth: 44, textAlign: 'right' }}>{value.effects}%</output>
      </label>
      <label style={row}>
        <input type="checkbox" checked={value.muted} onChange={(event) => onChange({ muted: event.target.checked })} style={{ width: 20, height: 20, accentColor: c.primary }} />
        <span>Mute this game</span>
      </label>
      {value.ludexaMuted && (
        <p data-ludexa-muted style={{ margin: '0 0 8px', color: c.muted, fontSize: 14 }}>
          Sound is off for all of Ludexa, so this game is silent. Turn it back on in Ludexa’s settings.
        </p>
      )}
      <label style={row}>
        <input
          type="checkbox"
          checked={flashing}
          onChange={(event) => onChange({ reducedFlashing: event.target.checked })}
          aria-describedby="adventure-flashing-help"
          style={{ width: 20, height: 20, accentColor: c.primary }}
        />
        <span>Reduce flashing</span>
      </label>
      <p id="adventure-flashing-help" style={{ margin: '0 0 8px 28px', color: c.muted, fontSize: 14 }}>
        No full-screen flashes when the hero is hurt, drinks a potion or meets his shadow.
        {value.reducedFlashing === null && deviceReducedMotion ? ' On because your device asks for reduced motion.' : ''}
      </p>
      <label style={row}>
        <input type="checkbox" checked={value.hud} onChange={(event) => onChange({ hud: event.target.checked })} style={{ width: 20, height: 20, accentColor: c.primary }} />
        <span>Show the level and time under the picture</span>
      </label>
      <label style={row}>
        <input type="checkbox" checked={value.retroScreen} onChange={(event) => onChange({ retroScreen: event.target.checked })} style={{ width: 20, height: 20, accentColor: c.primary }} />
        <span>Retro screen lines (optional look)</span>
      </label>
      <label style={row}>
        <input type="checkbox" checked={value.soundCues} onChange={(event) => onChange({ soundCues: event.target.checked })} style={{ width: 20, height: 20, accentColor: c.primary }} />
        <span>Show important sounds as text</span>
      </label>
    </section>
  );
}
