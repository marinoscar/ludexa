/**
 * The pause menu (#86; #89 adds the controller settings and controller
 * navigation; #91 the save status and Save and exit; #93 adds restart and the
 * rest of the settings; #95 adds Help; #205 adds Add 15 minutes).
 * It covers the stage, takes focus on Resume when it opens, keeps Tab inside
 * itself, and Esc resumes (unless the controls editor is waiting for a key,
 * which keeps Esc to cancel). Nothing here reaches the game while it is open:
 * the keyboard source only acts while the game is playing.
 *
 * Restart level, Add 15 minutes and New campaign ask first, inside the menu (focus on the safe
 * answer; Esc says no). No sign-in, sync or update prompt ever appears here.
 */
import type { GameTheme, PersistStatus } from '@ludexa/game-sdk';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import type { KeyBindings } from '../input/bindings';
import { ControlsEditor } from './ControlsEditor';
import { GamepadSettings, type GamepadSettingsProps } from './GamepadSettings';
import { HelpPanel, type HelpPanelProps } from './HelpPanel';
import { SoundDisplaySettings, type SoundDisplaySettingsProps } from './SoundDisplaySettings';
import { TouchSettings, type TouchSettingsProps } from './TouchSettings';

export interface PauseMenuProps {
  readonly theme: GameTheme;
  readonly bindings: KeyBindings;
  readonly onBindingsChange: (bindings: KeyBindings) => void;
  readonly onResume: () => void;
  readonly onExit?: () => void;
  /** On a touch device: the touch settings, and the way into the drag-to-place editor. */
  readonly touch?: Omit<TouchSettingsProps, 'theme'> & { readonly onMoveControls?: () => void };
  /** The controller settings (#89). */
  readonly gamepad?: Omit<GamepadSettingsProps, 'theme'>;
  /** Whether the campaign is on the device (#91), from the host. */
  readonly saveStatus?: PersistStatus;
  /** Save, then leave only once the save is confirmed (#91); resolves false when it could not be saved. */
  readonly onSaveAndExit?: () => Promise<boolean>;
  /** Sound and display (#93). */
  readonly presentation?: Omit<SoundDisplaySettingsProps, 'theme'>;
  /** Restart the level after the player confirms (#93); `restartNote` says what it costs. */
  readonly onRestartLevel?: () => void;
  readonly restartNote?: string;
  /** Add 15 minutes to a timed campaign after the player confirms (#205); absent when it cannot. `addTimeNote` says what it costs. */
  readonly onAddTime?: () => void;
  readonly addTimeNote?: string;
  /** A timed campaign's time left, as the menu shows it (#205), for example "59:56 left on the clock." */
  readonly clockLine?: string;
  /** End this campaign and start a new one after the player confirms `newCampaignQuestion` (#93). */
  readonly onNewCampaign?: () => void;
  readonly newCampaignQuestion?: string;
  /** Full screen (#94): whether it is on, whether the last request was refused, and the switch. */
  readonly fullscreen?: { readonly active: boolean; readonly refused: boolean; readonly toggle: () => void };
  /** Help (#95): the controls on this device, from the player's bindings, and the game's limits. */
  readonly help?: Omit<HelpPanelProps, 'theme' | 'title'>;
}

type Asking = 'restart' | 'time' | 'new' | null;

const QUESTION: Record<Exclude<Asking, null>, { readonly no: string; readonly yes: string }> = {
  restart: { no: 'Keep playing', yes: 'Restart level' },
  time: { no: 'Not now', yes: 'Add 15 minutes' },
  new: { no: 'Keep this campaign', yes: 'Start a new campaign' },
};

const SAVE_TEXT: Record<PersistStatus, string> = {
  saved: 'Progress saved. Continue starts again at the beginning of this level.',
  pending: 'Saving…',
  failed: 'Not saved: this device’s storage is not available. Play goes on, and the game tries again.',
};

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function PauseMenu({
  theme,
  bindings,
  onBindingsChange,
  onResume,
  onExit,
  touch,
  gamepad,
  saveStatus,
  onSaveAndExit,
  presentation,
  onRestartLevel,
  restartNote,
  onAddTime,
  addTimeNote,
  clockLine,
  onNewCampaign,
  newCampaignQuestion,
  fullscreen,
  help,
}: PauseMenuProps): ReactElement {
  const resume = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [controls, setControls] = useState(false);
  const [sound, setSound] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [asking, setAsking] = useState<Asking>(null);
  const opener = useRef<HTMLElement | null>(null);
  const ask = (what: Asking) => {
    opener.current = document.activeElement as HTMLElement | null;
    setAsking(what);
  };
  const stopAsking = () => {
    setAsking(null);
    // Back to the button that asked.
    queueMicrotask(() => opener.current?.focus({ preventScroll: true }));
  };
  // The safe answer has focus when a question opens.
  useEffect(() => {
    if (asking) cancel.current?.focus({ preventScroll: true });
  }, [asking]);
  const [leaving, setLeaving] = useState<'idle' | 'saving' | 'failed'>('idle');
  const c = theme.colors;

  useEffect(() => {
    resume.current?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // Esc answers an open question with No before it resumes.
      if (asking) stopAsking();
      else onResume();
      return;
    }
    if (event.key !== 'Tab' || !root.current) return;
    const items = [...root.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const button = { minHeight: 48, padding: '0 20px', borderRadius: 8, border: `1px solid ${c.muted}`, background: c.surface, color: c.text, font: 'inherit', cursor: 'pointer' } as const;
  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-labelledby="adventure-pause-heading"
      data-pause-menu
      onKeyDown={onKeyDown}
      style={{ position: 'absolute', inset: 0, background: 'rgba(0, 0, 0, 0.78)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflow: 'auto', padding: 12, boxSizing: 'border-box' }}
    >
      <div style={{ background: c.raised, color: c.text, borderRadius: 12, padding: 16, width: 'min(560px, 100%)', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 id="adventure-pause-heading" style={{ margin: 0, fontSize: 20 }}>
          Paused
        </h2>
        {clockLine && (
          <p role="status" data-clock-line style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>
            {clockLine}
          </p>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button ref={resume} type="button" onClick={onResume} style={{ ...button, background: c.primary, color: c.onPrimary, border: 0 }}>
            Resume
          </button>
          <button type="button" aria-expanded={controls} aria-controls="adventure-pause-controls" onClick={() => setControls((open) => !open)} style={button}>
            Controls
          </button>
          {help && (
            <button type="button" aria-expanded={helpOpen} aria-controls="adventure-pause-help" onClick={() => setHelpOpen((open) => !open)} style={button}>
              Help
            </button>
          )}
          {presentation && (
            <button type="button" aria-expanded={sound} aria-controls="adventure-pause-sound" onClick={() => setSound((open) => !open)} style={button}>
              Sound and display
            </button>
          )}
          {fullscreen && (
            <button type="button" aria-pressed={fullscreen.active} onClick={fullscreen.toggle} style={button}>
              {fullscreen.active ? 'Leave full screen' : 'Full screen'}
            </button>
          )}
          {onRestartLevel && (
            <button type="button" aria-haspopup="dialog" onClick={() => ask('restart')} style={button}>
              Restart level
            </button>
          )}
          {onAddTime && (
            <button type="button" aria-haspopup="dialog" data-add-time onClick={() => ask('time')} style={button}>
              Add 15 minutes
            </button>
          )}
          {onNewCampaign && (
            <button type="button" aria-haspopup="dialog" onClick={() => ask('new')} style={button}>
              New campaign
            </button>
          )}
          {touch?.onMoveControls && (
            <button type="button" onClick={touch.onMoveControls} style={button}>
              Move touch controls
            </button>
          )}
          {onSaveAndExit ? (
            <button
              type="button"
              disabled={leaving === 'saving'}
              onClick={() => {
                setLeaving('saving');
                void onSaveAndExit().then((ok) => setLeaving(ok ? 'idle' : 'failed'));
              }}
              style={button}
            >
              {leaving === 'saving' ? 'Saving…' : 'Save and exit'}
            </button>
          ) : (
            onExit && (
              <button type="button" onClick={onExit} style={button}>
                Back to library
              </button>
            )
          )}
        </div>
        {asking && (
          <div role="alertdialog" aria-modal="false" aria-labelledby="adventure-pause-question" data-pause-question={asking} style={{ border: `1px solid ${c.muted}`, borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p id="adventure-pause-question" style={{ margin: 0 }}>
              {asking === 'restart'
                ? `Restart this level from where you entered it?${restartNote ? ` ${restartNote}` : ''}`
                : asking === 'time'
                  ? `Add 15 minutes to the clock?${addTimeNote ? ` ${addTimeNote}` : ''}`
                  : (newCampaignQuestion ?? 'Start a new campaign? This campaign ends and is not kept.')}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button ref={cancel} type="button" onClick={stopAsking} style={button}>
                {QUESTION[asking].no}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAsking(null);
                  if (asking === 'restart') onRestartLevel?.();
                  else if (asking === 'time') {
                    onAddTime?.();
                    // Back to the menu (the game stays paused); focus returns to Resume.
                    queueMicrotask(() => resume.current?.focus({ preventScroll: true }));
                  } else onNewCampaign?.();
                }}
                style={{ ...button, background: c.primary, color: c.onPrimary, border: 0 }}
              >
                {QUESTION[asking].yes}
              </button>
            </div>
          </div>
        )}
        {fullscreen?.refused && !fullscreen.active && (
          <p role="status" data-fullscreen-refused style={{ margin: 0, color: c.muted }}>
            Full screen isn’t available here. The game goes on in the window.
          </p>
        )}
        {saveStatus && (
          <p role="status" data-save-status={saveStatus} style={{ margin: 0, color: saveStatus === 'failed' ? c.text : c.muted }}>
            {SAVE_TEXT[saveStatus]}
          </p>
        )}
        {leaving === 'failed' && (
          <div role="alert" data-save-exit-failed style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <p style={{ margin: 0, flex: 1, minWidth: 200 }}>The game could not be saved, so it did not leave. Try again, or leave without saving the last few seconds.</p>
            {onExit && (
              <button type="button" onClick={onExit} style={button}>
                Leave without saving
              </button>
            )}
          </div>
        )}
        {help && (
          <div id="adventure-pause-help" hidden={!helpOpen}>
            {helpOpen && <HelpPanel {...help} theme={theme} />}
          </div>
        )}
        {presentation && (
          <div id="adventure-pause-sound" hidden={!sound}>
            {sound && <SoundDisplaySettings {...presentation} theme={theme} />}
          </div>
        )}
        <div id="adventure-pause-controls" hidden={!controls}>
          {controls && touch && <TouchSettings layout={touch.layout} onChange={touch.onChange} physical={touch.physical} onPhysicalChange={touch.onPhysicalChange} theme={theme} />}
          {controls && <ControlsEditor bindings={bindings} onChange={onBindingsChange} theme={theme} />}
          {controls && gamepad && <GamepadSettings {...gamepad} theme={theme} />}
        </div>
      </div>
    </div>
  );
}
