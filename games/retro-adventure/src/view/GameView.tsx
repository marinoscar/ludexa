/**
 * The game view (#82, #83), loaded lazily: Phaser and the legacy runtime load
 * only when this mounts. It owns one adapter (src/runtime/adapter.ts) per
 * mount, so React StrictMode's double mount and leaving for another game each
 * destroy the adapter they made; the adapter drops events of any session that
 * is no longer current.
 */
import type { GameViewProps } from '@ludexa/game-sdk';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { toCampaignAction } from '../campaign/actions';
import type { CampaignAction, CampaignState } from '../campaign/engine';
import { practicePackManifest, practicePackSource } from '../content/bundled';
import { createInputCore } from '../input/core';
import { attachBasicKeyboard } from '../input/keyboard-basic';
import { clearInputOnLifecycle } from '../input/lifecycle';
import { createAdventureRuntime } from '../runtime/adapter';
import { mountLegacySession } from '../runtime/legacy-runtime';
import { preparePack } from '../runtime/pack';

type Phase = { kind: 'loading' } | { kind: 'playing' } | { kind: 'error'; message: string };

export default function GameView({ state, dispatch, theme, manifest, onExit }: GameViewProps<CampaignState, CampaignAction>): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const entry = useRef({ level: state.level, health: state.health, maxHealth: state.maxHealth, mode: state.mode });
  const finished = state.status !== 'playing';
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  useEffect(() => {
    if (finished) return;
    const container = host.current;
    if (!container) return;
    const runtime = createAdventureRuntime({
      container,
      loadPack: async () => preparePack(await practicePackSource()),
      mount: mountLegacySession,
    });
    const input = createInputCore();
    runtime.setInput(input);
    const detachKeyboard = attachBasicKeyboard(window, input);
    const detachLifecycle = clearInputOnLifecycle(window, document, input);
    let lastLevel = Number.POSITIVE_INFINITY;
    const off = runtime.subscribe((event) => {
      if (event.type === 'ready') setPhase({ kind: 'playing' });
      else if (event.type === 'fatalError') setPhase({ kind: 'error', message: event.detail });
      const action = toCampaignAction(event, lastLevel);
      if (!action) return;
      dispatchRef.current(action);
      if (action.type === 'campaignCompleted') runtime.destroy();
    });
    void practicePackManifest()
      .then((manifest) => {
        lastLevel = Math.max(...manifest.levels.map((l) => l.number));
        const { level, health, maxHealth, mode } = entry.current;
        return runtime.start({
          timed: mode === 'classic',
          checkpoint: { level: level <= lastLevel ? level : 1, health, maxHealth, elapsedMs: 0, clockStarted: false },
        });
      })
      .catch((error: unknown) => {
        if (!runtime.destroyed) setPhase({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      off();
      detachKeyboard();
      detachLifecycle();
      input.clear('exit');
      runtime.destroy();
    };
  }, [finished]);

  const c = theme.colors;
  const button = { minHeight: 48, padding: '0 16px', background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8 } as const;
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
            <button type="button" onClick={onExit} style={button}>
              Back to library
            </button>
          )}
        </div>
      )}
      {finished && (
        <div role="status" style={{ textAlign: 'center' }}>
          <p>{state.status === 'won' ? 'You finished the practice levels.' : 'Time ran out.'}</p>
          {onExit && (
            <button type="button" onClick={onExit} style={button}>
              Back to library
            </button>
          )}
        </div>
      )}
    </div>
  );
}
