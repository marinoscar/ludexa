/**
 * The modes' settings (#90): Relaxed's guard strength and the level Practice
 * starts on (any level reached in Classic or Relaxed). Both apply to the next
 * campaign; a campaign in progress keeps the rules it started with.
 */
import type { GameSettings, GameTheme } from '@ludexa/game-sdk';
import { useState, type ReactElement } from 'react';
import { GUARD_STRENGTHS } from '../campaign/state';
import { PRACTICE_LEVEL_SETTING, readHighestLevel, readPracticeLevel, readRelaxedStrength, RELAXED_STRENGTH_SETTING } from '../campaign/mode-settings';

const STRENGTH_LABELS: Record<number, string> = { 25: 'Gentle (25%)', 50: 'Easier (50%)', 75: 'Fair (75%)', 100: 'Original (100%)' };

export function ModeSettings({ settings, theme }: { settings: GameSettings; theme: GameTheme }): ReactElement {
  const [strength, setStrength] = useState(() => readRelaxedStrength(settings));
  const [level, setLevel] = useState(() => readPracticeLevel(settings));
  const highest = readHighestLevel(settings);
  const c = theme.colors;
  const field = { minHeight: 44, padding: '0 8px', borderRadius: 8, border: `1px solid ${c.muted}`, background: c.surface, color: c.text, font: 'inherit' } as const;
  return (
    <section aria-labelledby="adventure-modes-heading" data-mode-settings>
      <h3 id="adventure-modes-heading" style={{ fontSize: 16, margin: '0 0 4px' }}>
        Modes
      </h3>
      <p style={{ margin: '0 0 12px', color: c.muted }}>
        Classic gives you 60 minutes of play with the original guards. These choices apply to your next campaign.
      </p>
      <label style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ flex: 1, minWidth: 180 }}>Relaxed: guard strength</span>
        <select
          value={strength}
          onChange={(event) => {
            const next = Number(event.target.value);
            setStrength(next);
            void settings.set(RELAXED_STRENGTH_SETTING, next);
          }}
          style={field}
        >
          {GUARD_STRENGTHS.map((s) => (
            <option key={s} value={s}>
              {STRENGTH_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <label style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1, minWidth: 180 }}>Practice: start on level</span>
        <select
          value={level}
          onChange={(event) => {
            const next = Number(event.target.value);
            setLevel(next);
            void settings.set(PRACTICE_LEVEL_SETTING, next);
          }}
          style={field}
        >
          {Array.from({ length: highest }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              Level {n}
            </option>
          ))}
        </select>
      </label>
      {highest === 1 && <p style={{ margin: '4px 0 0', color: c.muted, fontSize: 14 }}>Reach more levels in Classic or Relaxed to practise them.</p>}
    </section>
  );
}
