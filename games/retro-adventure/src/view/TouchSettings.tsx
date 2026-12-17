/**
 * The touch section of the controls settings (#88): control style, size,
 * opacity, spacing, mirror, the joystick's dead zone, what to do when a
 * keyboard or controller is used, and a reset. Native radios, checkboxes and
 * ranges, each at least 44 px tall; works from the keyboard and with a screen
 * reader. Positions are changed by dragging, in the game (pause menu → Move
 * controls); this section can put them back.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import type { ReactElement, ReactNode } from 'react';
import {
  CONTROL_STYLES,
  DEFAULT_TOUCH_LAYOUT,
  SIZE_LABELS,
  SIZE_PRESETS,
  SPACING_LABELS,
  SPACINGS,
  STYLE_LABELS,
  type TouchLayout,
} from '../input/touch-layout';

export type PhysicalInputChoice = 'ask' | 'hide' | 'keep';
export const PHYSICAL_INPUT_SETTING = 'touch.physicalInput';
export const parsePhysicalChoice = (value: unknown): PhysicalInputChoice => (value === 'hide' || value === 'keep' ? value : 'ask');

export interface TouchSettingsProps {
  readonly layout: TouchLayout;
  readonly onChange: (layout: TouchLayout) => void;
  readonly physical: PhysicalInputChoice;
  readonly onPhysicalChange: (choice: PhysicalInputChoice) => void;
  readonly theme: GameTheme;
}

function Radios<T extends string>({ legend, name, values, labels, value, onChange }: { legend: string; name: string; values: readonly T[]; labels: Readonly<Record<T, string>>; value: T; onChange: (v: T) => void }): ReactElement {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
      <legend style={{ fontWeight: 600, padding: 0, marginBottom: 4 }}>{legend}</legend>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        {values.map((v) => (
          <label key={v} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} style={{ width: 20, height: 20 }} />
            {labels[v]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Row({ children }: { children: ReactNode }): ReactElement {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>{children}</div>;
}

export function TouchSettings({ layout, onChange, physical, onPhysicalChange, theme }: TouchSettingsProps): ReactElement {
  const c = theme.colors;
  const set = (patch: Partial<TouchLayout>) => onChange(Object.freeze({ ...layout, ...patch }));
  const isDefault = JSON.stringify(layout) === JSON.stringify(DEFAULT_TOUCH_LAYOUT);
  return (
    <section aria-labelledby="touch-settings-heading" data-touch-settings style={{ display: 'flex', flexDirection: 'column', gap: 12, color: c.text }}>
      <h3 id="touch-settings-heading" style={{ margin: 0, fontSize: 16 }}>
        Touch
      </h3>
      <Radios legend="Control style" name="touch-style" values={CONTROL_STYLES} labels={STYLE_LABELS} value={layout.style} onChange={(style) => set({ style })} />
      {layout.style === 'gestures' && <p style={{ margin: 0, color: c.muted }}>Touch the picture itself: its left or right third to move, its top third to jump, its bottom third to crouch, its middle for the action.</p>}
      {layout.style !== 'gestures' && (
        <>
          <Radios legend="Button size" name="touch-size" values={SIZE_PRESETS} labels={SIZE_LABELS} value={layout.size} onChange={(size) => set({ size })} />
          <Radios legend="Space between Jump and Action" name="touch-spacing" values={SPACINGS} labels={SPACING_LABELS} value={layout.spacing} onChange={(spacing) => set({ spacing })} />
          <Row>
            <label htmlFor="touch-opacity" style={{ fontWeight: 600 }}>
              Opacity: {Math.round(layout.opacity * 100)}%
            </label>
            <input id="touch-opacity" type="range" min={30} max={100} step={5} value={Math.round(layout.opacity * 100)} onChange={(e) => set({ opacity: Number(e.target.value) / 100 })} style={{ minHeight: 44 }} />
          </Row>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44 }}>
            <input type="checkbox" checked={layout.mirror} onChange={(e) => set({ mirror: e.target.checked })} style={{ width: 20, height: 20 }} />
            Left-handed (movement on the right, Jump and Action on the left)
          </label>
        </>
      )}
      {layout.style === 'joystick' && (
        <Row>
          <label htmlFor="touch-dead-zone" style={{ fontWeight: 600 }}>
            Joystick dead zone: {Math.round(layout.deadZone * 100)}%
          </label>
          <input id="touch-dead-zone" type="range" min={10} max={50} step={5} value={Math.round(layout.deadZone * 100)} onChange={(e) => set({ deadZone: Number(e.target.value) / 100 })} style={{ minHeight: 44 }} />
        </Row>
      )}
      <Radios
        legend="When a keyboard or controller is used"
        name="touch-physical"
        values={['ask', 'hide', 'keep'] as const}
        labels={{ ask: 'Ask', hide: 'Hide touch controls', keep: 'Keep them' }}
        value={physical}
        onChange={onPhysicalChange}
      />
      <div>
        <button
          type="button"
          disabled={isDefault}
          onClick={() => onChange(DEFAULT_TOUCH_LAYOUT)}
          style={{ minHeight: 44, padding: '0 12px', borderRadius: 8, border: `1px solid ${c.muted}`, background: c.surface, color: c.text, font: 'inherit', opacity: isDefault ? 0.6 : 1 }}
        >
          Reset touch controls
        </button>
      </div>
    </section>
  );
}
