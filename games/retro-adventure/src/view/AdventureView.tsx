/**
 * The game view (#82), loaded lazily: Phaser and the legacy runtime load only
 * when this mounts (src/runtime/legacy.ts). It mounts one legacy session on
 * the bundled practice pack at the campaign's level, forwards the runtime's
 * campaign events to the controller, and destroys the session on unmount.
 */
import type { GameViewProps } from '@ludexa/game-sdk';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { CampaignAction, CampaignState } from '../campaign/engine';
import { practicePackManifest, practicePackSource } from '../content/bundled';
import { basicKeyboard } from '../input/keyboard-basic';
import type { LegacyEvent } from '../runtime/host';
import { mountLegacySession, type LegacySession } from '../runtime/legacy-runtime';
import { preparePack } from '../runtime/pack';

type Phase = { kind: 'loading' } | { kind: 'playing' } | { kind: 'error'; message: string };

/** The campaign events the controller keeps; everything else stays in the view. */
export function toCampaignAction(event: LegacyEvent, lastLevel: number): CampaignAction | null {
  switch (event.type) {
    case 'levelStarted':
    case 'died':
    case 'timerExpired':
    case 'campaignCompleted':
      return event;
    case 'levelCompleted':
      return event.nextLevel > lastLevel ? { type: 'campaignCompleted', level: event.level } : event;
    default:
      return null;
  }
}

export default function AdventureView({ state, dispatch, theme, manifest, onExit }: GameViewProps<CampaignState, CampaignAction>): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const startLevel = useRef(state.level);
  const startHealth = useRef(state.health);
  const startMode = useRef(state.mode);
  const startMaxHealth = useRef(state.maxHealth);
  const finished = state.status !== 'playing';
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  useEffect(() => {
    if (finished) return;
    const container = host.current;
    if (!container) return;
    let session: LegacySession | null = null;
    let cancelled = false;
    const keyboard = basicKeyboard(window);
    void (async () => {
      try {
        const manifest = await practicePackManifest();
        const lastLevel = Math.max(...manifest.levels.map((l) => l.number));
        const pack = await preparePack(await practicePackSource());
        if (cancelled) return;
        const level = startLevel.current <= lastLevel ? startLevel.current : 1;
        session = await mountLegacySession({
          container,
          pack,
          timed: startMode.current === 'classic',
          input: keyboard,
          config: { level, maxHealth: startMaxHealth.current, health: startHealth.current, strength: 100, clockStarted: false, autoStart: true, entryState: 'Game' },
          onEvent: (event) => {
            const action = toCampaignAction(event, lastLevel);
            if (!action) return;
            dispatchRef.current(action);
            if (action.type === 'campaignCompleted') session?.destroy();
          },
        });
        if (cancelled) session.destroy();
        else setPhase({ kind: 'playing' });
      } catch (error) {
        if (!cancelled) setPhase({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => {
      cancelled = true;
      keyboard.dispose();
      session?.destroy();
    };
    // One session per mount: the runtime moves between levels itself.
  }, [finished]);

  const c = theme.colors;
  return (
    <div data-game="retro-adventure" role="region" aria-label={manifest.name} style={{ background: c.ground, color: c.text, minHeight: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 8 }}>
      <div
        ref={host}
        data-adventure-stage
        aria-label="Game screen"
        role="img"
        style={{ width: '100%', maxWidth: 960, aspectRatio: '8 / 5', background: '#000', display: phase.kind === 'error' || finished ? 'none' : 'block' }}
      />
      {phase.kind === 'loading' && !finished && <p role="status">Loading…</p>}
      {phase.kind === 'error' && (
        <div role="alert" style={{ textAlign: 'center' }}>
          <p>The game could not start: {phase.message}</p>
          {onExit && (
            <button type="button" onClick={onExit} style={{ minHeight: 48, padding: '0 16px', background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8 }}>
              Back to library
            </button>
          )}
        </div>
      )}
      {finished && (
        <div role="status" style={{ textAlign: 'center' }}>
          <p>{state.status === 'won' ? 'You finished the practice levels.' : 'Time ran out.'}</p>
          {onExit && (
            <button type="button" onClick={onExit} style={{ minHeight: 48, padding: '0 16px', background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8 }}>
              Back to library
            </button>
          )}
        </div>
      )}
    </div>
  );
}
