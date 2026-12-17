/**
 * The Solitaire settings sheet (issues #22, #23, #26): the game menu's panel on the
 * table, and the same sheet on the game's page (`SolitaireSettingsView`). It edits
 * every setting under `game.solitaire.`: the next game's draw mode, scoring and Timed;
 * the timer, tap-to-move, hints, letter shortcuts and auto-finish; the table colour,
 * card back, four-colour deck and left-handed layout; sound, vibration and reduced
 * motion.
 *
 * A change that needs a new deal (draw mode, scoring, Timed) never touches the game in
 * progress (R14): the sheet says it applies to the next game and offers to start one now.
 *
 * Every control is a native radio or checkbox (Tab between groups, arrows inside a
 * radio group, Space to toggle), at least 48 px tall, and the sheet wraps and scrolls
 * inside 360 px. Esc closes it.
 */
import { useEffect, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { SOLITAIRE_MODES, type SolitaireModeId } from '../manifest';
import { AUTO_FINISH_CHOICES, DEFAULT_PREFERENCES, PREFERENCE_KEYS, pendingChanges, SCORING_CHOICES, type NextGame, type Preferences } from '../settings';
import { APPEARANCE_KEYS, CARD_BACKS, FELT, TABLE_COLORS, type Appearance } from './appearance';
import { CardBack, FONT_BODY, FONT_DISPLAY } from './Card';
import { BarButton, ICONS } from './controls';
import { INTERACTION_KEYS, type InteractionSettings } from './motion';

/** A setting the sheet changes: an appearance, interaction or preference key. */
export type MenuSettingKey = keyof typeof APPEARANCE_KEYS | keyof typeof INTERACTION_KEYS | keyof typeof PREFERENCE_KEYS;

/** The stored key (under `game.solitaire.`) of a sheet setting. */
export function settingStoreKey(key: MenuSettingKey): string {
  if (key in APPEARANCE_KEYS) return APPEARANCE_KEYS[key as keyof typeof APPEARANCE_KEYS];
  if (key in INTERACTION_KEYS) return INTERACTION_KEYS[key as keyof typeof INTERACTION_KEYS];
  return PREFERENCE_KEYS[key as keyof typeof PREFERENCE_KEYS];
}

export interface TableMenuProps {
  readonly appearance: Appearance;
  /** Input, motion, sound and vibration switches (#23). Omitted: not shown. */
  readonly interaction?: InteractionSettings;
  /** Next-game and play preferences (#26). Omitted: not shown. */
  readonly preferences?: Preferences;
  /** The game in progress (on the table): new-game changes then apply to the next game. */
  readonly current?: NextGame;
  /** Starting a new game now would count the game in progress as a loss. */
  readonly loss?: boolean;
  /** Start a new game now: in `mode` when the draw mode changed, else in this mode. */
  readonly onNewGame?: (request: { readonly mode?: string }) => void;
  readonly onChange: (key: MenuSettingKey, value: unknown) => void;
  readonly onClose: () => void;
  /** `table`: a panel over the table (default); `page`: a sheet the host places. */
  readonly placement?: 'table' | 'page';
}

const LEGEND = { color: FELT.muted, font: `600 13px/1.4 ${FONT_BODY}`, padding: 0 } as const;
const SECTION = { margin: '16px 0 0', font: `800 15px/1.3 ${FONT_DISPLAY}` } as const;
// Native inputs keep their keyboard behaviour; a focused one is ringed in Token (A6).
const FOCUS_CSS = `[data-settings-sheet] input[type="radio"]:focus-visible + span { outline: 3px solid ${FELT.token} !important; outline-offset: 2px; }
[data-settings-sheet] input[type="checkbox"]:focus-visible, [data-settings-sheet] button:focus-visible { outline: 3px solid ${FELT.token}; outline-offset: 2px; }`;

const VISUALLY_HIDDEN_INPUT = { position: 'absolute', opacity: 0, width: 1, height: 1, margin: 0 } as const;

function Swatch({ selected, children, label, onSelect, name }: { selected: boolean; children: ReactNode; label: string; onSelect: () => void; name: string }): ReactElement {
  return (
    <label style={{ position: 'relative', display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 56, minHeight: 48, cursor: 'pointer', font: `500 12px/1.2 ${FONT_BODY}`, color: FELT.text }}>
      <input type="radio" name={name} checked={selected} onChange={onSelect} style={VISUALLY_HIDDEN_INPUT} />
      <span style={{ outline: selected ? `3px solid ${FELT.text}` : '3px solid transparent', outlineOffset: 2, borderRadius: 8, display: 'block' }}>{children}</span>
      {label}
    </label>
  );
}

/** A row of choices (a radio group): the selected one is filled. */
function Choices<T extends string>({ legend, name, value, choices, onSelect }: { legend: string; name: string; value: T; choices: readonly { id: T; label: string }[]; onSelect: (id: T) => void }): ReactElement {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: '8px 0 0', minWidth: 0 }}>
      <legend style={LEGEND}>{legend}</legend>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        {choices.map((c) => {
          const selected = c.id === value;
          return (
            <label key={c.id} style={{ position: 'relative', display: 'inline-flex', cursor: 'pointer' }}>
              <input type="radio" name={name} value={c.id} checked={selected} onChange={() => onSelect(c.id)} style={VISUALLY_HIDDEN_INPUT} />
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: 48,
                  minWidth: 72,
                  padding: '0 14px',
                  boxSizing: 'border-box',
                  borderRadius: 12,
                  border: `1.5px solid ${selected ? FELT.token : `${FELT.muted}88`}`,
                  background: selected ? FELT.token : 'transparent',
                  color: selected ? FELT.suitBlack : FELT.text,
                  font: `${selected ? 700 : 500} 14px/1.2 ${FONT_BODY}`,
                }}
              >
                {c.label}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function Toggle({ checked, label, onChange, disabled, note }: { checked: boolean; label: string; onChange: (value: boolean) => void; disabled?: boolean; note?: string }): ReactElement {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 48, cursor: disabled ? 'default' : 'pointer', font: `500 14px/1.2 ${FONT_BODY}`, color: disabled ? `${FELT.text}99` : FELT.text }}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ width: 22, height: 22, flex: 'none', accentColor: FELT.token }} />
      <span>
        {label}
        {note && <span style={{ display: 'block', color: FELT.muted, font: `400 12px/1.3 ${FONT_BODY}`, marginTop: 2 }}>{note}</span>}
      </span>
    </label>
  );
}

const modeLabel = (id: SolitaireModeId) => SOLITAIRE_MODES.find((m) => m.id === id)?.label ?? id;

/** The settings sheet (the game menu). */
export function TableMenu({ appearance, interaction, preferences, current, loss, onNewGame, onChange, onClose, placement = 'table' }: TableMenuProps): ReactElement {
  const first = useRef<HTMLDivElement | null>(null);
  const swatchBack = useMemo(() => {
    const metrics = { width: 36, height: 50, radius: 4, rankFont: 12, indexSuit: 10, indexHeight: 14, pip: 18, upNominal: 20, upMin: 18, upFloor: 14, downNominal: 6, downMin: 4, downFloor: 3 };
    return (back: (typeof CARD_BACKS)[number]) => (
      <span style={{ position: 'relative', display: 'block', width: 36, height: 50 }}>
        <CardBack metrics={metrics} back={back} style={{ left: 0, top: 0 }} />
      </span>
    );
  }, []);

  // Focus moves into the sheet when it opens, so the keyboard starts there.
  useEffect(() => {
    first.current?.querySelector<HTMLElement>('button')?.focus();
  }, []);

  const prefs = preferences ?? DEFAULT_PREFERENCES;
  const pending = preferences && current ? pendingChanges(current, preferences) : null;
  const changed = pending && (pending.drawMode || pending.scoring);
  const onTable = placement === 'table';

  return (
    <div
      id="solitaire-menu"
      role="dialog"
      aria-label="Solitaire settings"
      data-settings-sheet={placement}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
      style={{
        position: onTable ? 'absolute' : 'relative',
        zIndex: 5,
        right: onTable ? 8 : undefined,
        bottom: onTable ? 8 : undefined,
        width: onTable ? 'min(440px, calc(100% - 16px))' : 'min(480px, calc(100vw - 16px))',
        maxWidth: onTable ? 'calc(100% - 16px)' : undefined,
        maxHeight: onTable ? 'calc(100% - 16px)' : 'calc(100dvh - 16px)',
        overflow: 'auto',
        boxSizing: 'border-box',
        padding: 16,
        background: appearance.table.bar,
        color: FELT.text,
        border: `1px solid ${FELT.muted}55`,
        borderRadius: 16,
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
        fontFamily: FONT_BODY,
        overflowWrap: 'anywhere',
      }}
    >
      <style>{FOCUS_CSS}</style>
      <div ref={first} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <h2 style={{ margin: 0, font: `800 18px/1.2 ${FONT_DISPLAY}` }}>Solitaire settings</h2>
        <BarButton label="Close" icon={ICONS.close} onClick={onClose} action="close-settings" />
      </div>

      {preferences && (
        <section aria-labelledby="solitaire-settings-next">
          <h3 id="solitaire-settings-next" style={SECTION}>
            New games
          </h3>
          <Choices legend="Draw" name="solitaire-draw" value={prefs.drawMode} choices={SOLITAIRE_MODES} onSelect={(id) => onChange('drawMode', id)} />
          <Choices legend="Scoring" name="solitaire-scoring" value={prefs.scoring} choices={SCORING_CHOICES} onSelect={(id) => onChange('scoring', id)} />
          <Toggle
            label="Timed scoring"
            note={prefs.scoring === 'standard' ? 'Points off every 10 seconds, a bonus for a fast win.' : 'With Standard scoring only.'}
            checked={prefs.scoring === 'standard' && prefs.timed}
            disabled={prefs.scoring !== 'standard'}
            onChange={(v) => onChange('timed', v)}
          />
          {current && (
            <div data-pending={changed ? 'yes' : 'no'} style={{ marginTop: 8, font: `400 13px/1.4 ${FONT_BODY}`, color: FELT.muted }}>
              {changed ? (
                <div style={{ padding: 12, borderRadius: 12, border: `1px solid ${FELT.token}`, color: FELT.text }}>
                  <p role="status" style={{ margin: 0 }}>
                    {pending!.drawMode
                      ? `${modeLabel(prefs.drawMode)} needs a new deal. It applies to your next game; this ${modeLabel(current.drawMode === 3 ? 'draw-3' : 'draw-1')} game stays saved.`
                      : `The new scoring needs a new deal. It applies to your next game.${loss ? ' Starting one now counts this game as a loss.' : ''}`}
                  </p>
                  {onNewGame && (
                    <button
                      type="button"
                      data-action="new-game-now"
                      onClick={() => onNewGame(pending!.drawMode ? { mode: prefs.drawMode } : {})}
                      style={{ marginTop: 8, minHeight: 48, padding: '0 16px', borderRadius: 12, border: 0, background: FELT.token, color: FELT.suitBlack, font: `700 14px/1.2 ${FONT_BODY}`, cursor: 'pointer' }}
                    >
                      {pending!.drawMode ? `Play ${modeLabel(prefs.drawMode)} now` : 'Start a new game now'}
                    </button>
                  )}
                </div>
              ) : (
                'Draw and scoring apply to new games; a game in progress keeps its own.'
              )}
            </div>
          )}
        </section>
      )}

      {(preferences || interaction) && (
        <section aria-labelledby="solitaire-settings-play">
          <h3 id="solitaire-settings-play" style={SECTION}>
            Play
          </h3>
          {preferences && <Toggle label="Show timer" checked={prefs.showTimer} onChange={(v) => onChange('showTimer', v)} />}
          {interaction && preferences && <Toggle label="Tap to move" note="Off: a tap picks a card up, a double-tap sends it to its foundation." checked={interaction.tapToMove} onChange={(v) => onChange('tapToMove', v)} />}
          {preferences && <Toggle label="Hints" checked={prefs.hints} onChange={(v) => onChange('hints', v)} />}
          {interaction && preferences && <Toggle label="Letter shortcuts" note="D draws, Z undoes, H hints." checked={interaction.letterShortcuts} onChange={(v) => onChange('letterShortcuts', v)} />}
          {preferences && <Choices legend="Auto-finish" name="solitaire-auto-finish" value={prefs.autoFinish} choices={AUTO_FINISH_CHOICES} onSelect={(id) => onChange('autoFinish', id)} />}
        </section>
      )}

      <section aria-labelledby="solitaire-settings-table">
        <h3 id="solitaire-settings-table" style={SECTION}>
          Table and cards
        </h3>
        <fieldset style={{ border: 0, padding: 0, margin: '8px 0 0', minWidth: 0 }}>
          <legend style={LEGEND}>Table colour</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {TABLE_COLORS.map((t) => (
              <Swatch key={t.id} name="solitaire-table" label={t.label} selected={appearance.table.id === t.id} onSelect={() => onChange('table', t.id)}>
                <span style={{ display: 'block', width: 36, height: 36, borderRadius: 8, background: t.table, border: `1.5px solid ${FELT.cardFace}` }} />
              </Swatch>
            ))}
          </div>
        </fieldset>
        <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0', minWidth: 0 }}>
          <legend style={LEGEND}>Card back</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {CARD_BACKS.map((b) => (
              <Swatch key={b.id} name="solitaire-back" label={b.label} selected={appearance.back.id === b.id} onSelect={() => onChange('back', b.id)}>
                {swatchBack(b)}
              </Swatch>
            ))}
          </div>
        </fieldset>
        <div style={{ marginTop: 8 }}>
          <Toggle label="Four-colour deck" checked={appearance.fourColor} onChange={(v) => onChange('fourColor', v)} />
          <Toggle label="Left-handed layout" checked={appearance.leftHanded} onChange={(v) => onChange('leftHanded', v)} />
        </div>
      </section>

      {interaction && (
        <section aria-labelledby="solitaire-settings-sound">
          <h3 id="solitaire-settings-sound" style={SECTION}>
            Sound and motion
          </h3>
          <Toggle label="Sound" checked={interaction.sound} onChange={(v) => onChange('sound', v)} />
          <Toggle label="Vibration" checked={interaction.haptics} onChange={(v) => onChange('haptics', v)} />
          <Toggle label="Reduce motion" checked={interaction.reducedMotion} onChange={(v) => onChange('reducedMotion', v)} />
        </section>
      )}
    </div>
  );
}
