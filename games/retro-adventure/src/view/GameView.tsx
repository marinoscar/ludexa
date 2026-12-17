/**
 * The game view (#82, #83), loaded lazily: Phaser and the legacy runtime load
 * only when this mounts. It owns one adapter (src/runtime/adapter.ts) per
 * mount, so React StrictMode's double mount and leaving for another game each
 * destroy the adapter they made; the adapter drops events of any session that
 * is no longer current.
 *
 * Keyboard (#86): the stage is a focusable surface that takes focus when the
 * game is ready; keys are read there only, through the player's bindings
 * (stored per profile). Esc, or the window losing focus, pauses: the pause
 * menu takes focus (Resume first), and Resume gives it back to the stage.
 *
 * Touch (#87): on a device whose main pointer is coarse, the on-screen
 * controller surrounds the stage (D-pad left, Jump and Action right, Pause and
 * Time on top), outside the picture, so it never covers health or time. Its
 * Jump and Action labels follow the hero's current action.
 */
import type { GameViewProps } from '@ludexa/game-sdk';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { toCampaignAction } from '../campaign/actions';
import type { CampaignAction, CampaignState } from '../campaign/engine';
import { practicePackManifest, practicePackSource } from '../content/bundled';
import { createInputCore, type InputCore } from '../input/core';
import { heroContext, prefersTouchControls, TouchController, type HeroContext } from '../input/touch-controller';
import { BINDINGS_SETTING, parseBindings, serializeBindings, type KeyBindings } from '../input/bindings';
import { keyLabel } from '../input/key-labels';
import { attachKeyboard } from '../input/keyboard';
import { clearInputOnLifecycle } from '../input/lifecycle';
import { createAdventureRuntime } from '../runtime/adapter';
import { mountLegacySession } from '../runtime/legacy-runtime';
import { preparePack } from '../runtime/pack';
import type { AdventureRuntime } from '../runtime/adapter';
import { PauseMenu } from './PauseMenu';
import { STAGE_CSS, stageBoxStyle } from './stage';
import { useLayoutMap } from './ControlsEditor';

type Phase = { kind: 'loading' } | { kind: 'playing' } | { kind: 'error'; message: string };

export default function GameView({ state, dispatch, services, theme, manifest, onExit }: GameViewProps<CampaignState, CampaignAction>): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [paused, setPaused] = useState(false);
  const [bindings, setBindingsState] = useState<KeyBindings>(() => parseBindings(services.settings.get<unknown>(BINDINGS_SETTING, null)));
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const playing = useRef(false);
  const control = useRef<{ runtime: AdventureRuntime; pause: () => void; resume: () => void } | null>(null);
  const layout = useLayoutMap();
  const [core, setCore] = useState<InputCore | null>(null);
  const [touch] = useState(() => prefersTouchControls());
  const [context, setContext] = useState<HeroContext>('moving');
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
    setCore(input);
    let ready = false;
    let isPaused = false;
    const pause = () => {
      if (!ready || isPaused || runtime.destroyed) return;
      isPaused = true;
      playing.current = false;
      input.suspend('pause');
      runtime.pause();
      setPaused(true);
    };
    const resume = () => {
      if (!isPaused || runtime.destroyed) return;
      isPaused = false;
      input.resume();
      runtime.resume();
      playing.current = true;
      setPaused(false);
      container.focus({ preventScroll: true });
    };
    control.current = { runtime, pause, resume };
    const detachKeyboard = attachKeyboard({ surface: container, core: input, bindings: () => bindingsRef.current, active: () => playing.current });
    const offPause = input.onEdge((edge) => {
      if (edge === 'pause') pause();
    });
    const detachLifecycle = clearInputOnLifecycle(window, document, input, () => pause());
    let lastLevel = Number.POSITIVE_INFINITY;
    const off = runtime.subscribe((event) => {
      if (event.type === 'ready') {
        ready = true;
        playing.current = true;
        setPhase({ kind: 'playing' });
        container.focus({ preventScroll: true });
      } else if (event.type === 'fatalError') setPhase({ kind: 'error', message: event.detail });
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
      playing.current = false;
      control.current = null;
      setCore(null);
      off();
      offPause();
      detachKeyboard();
      detachLifecycle();
      input.clear('exit');
      runtime.destroy();
    };
  }, [finished]);

  // The touch buttons' labels follow the hero (Jump, Climb or Block; Action, Grab or Strike).
  const live = phase.kind === 'playing' && !paused && !finished;
  useEffect(() => {
    if (!touch || !live) return;
    const timer = window.setInterval(() => {
      const action = control.current?.runtime.snapshot()?.probe?.action;
      setContext(heroContext(action));
    }, 250);
    return () => window.clearInterval(timer);
  }, [touch, live]);

  const changeBindings = useCallback(
    (next: KeyBindings) => {
      setBindingsState(next);
      void services.settings.set(BINDINGS_SETTING, serializeBindings(next));
    },
    [services.settings],
  );
  const hint = `${keyLabel(bindings.left[0] ?? 'ArrowLeft', layout)} and ${keyLabel(bindings.right[0] ?? 'ArrowRight', layout)} move, ${keyLabel(bindings.action[0] ?? 'ShiftLeft', layout)} for action, Esc pauses.`;

  const c = theme.colors;
  const stage = (
    <div style={{ ...stageBoxStyle, display: phase.kind === 'error' || finished ? 'none' : 'block' }}>
      <style>{STAGE_CSS}</style>
      <div
        ref={host}
        data-adventure-stage
        tabIndex={0}
        role="application"
        aria-roledescription="game"
        aria-label="Game screen"
        aria-describedby="adventure-keys-hint"
        onPointerDown={(event) => event.currentTarget.focus({ preventScroll: true })}
        style={{ width: '100%', aspectRatio: '8 / 5', background: '#000', outlineOffset: 2 }}
      />
      {paused && (
        <PauseMenu
          theme={theme}
          bindings={bindings}
          onBindingsChange={changeBindings}
          onResume={() => control.current?.resume()}
          onExit={onExit}
        />
      )}
    </div>
  );
  const button = { minHeight: 48, padding: '0 16px', background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8 } as const;
  return (
    <div data-game="retro-adventure" role="region" aria-label={manifest.name} style={{ background: c.ground, color: c.text, minHeight: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 8 }}>
      {touch ? (
        <TouchController core={core} theme={theme} context={context} enabled={live} vibrate={(ms) => services.vibrate(ms)}>
          {stage}
        </TouchController>
      ) : (
        stage
      )}
      <p id="adventure-keys-hint" style={{ margin: 0, color: c.muted, fontSize: 14, display: phase.kind === 'playing' && !finished && !touch ? 'block' : 'none' }}>
        {hint}
      </p>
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
