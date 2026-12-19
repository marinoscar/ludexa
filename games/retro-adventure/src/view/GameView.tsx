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
 *
 * Time (#90): each runtime starts from the campaign's saved clock, never from
 * zero, and the view copies the runtime's active clock into the campaign
 * (`clockSynced`) on pause, every few seconds of play, before each campaign
 * event and on exit, so a restart or reload cannot refill a Classic countdown.
 *
 * Menus (#93): the pause menu restarts the level (the clock goes on) and starts
 * a new campaign through the host, each after the player confirms; the sound
 * and display settings drive the runtime's music and effects volumes, reduced
 * flashing, the level and time line and the optional retro screen lines.
 *
 * Screen (#94): the picture is fitted by `useStageFit` (whole-number scale where
 * practical, letterboxed, safe areas respected) and a resize, rotation or fold
 * never restarts the game. Full screen is asked for on a tap in the pause menu;
 * the wake lock is held only while playing. Sound starts on the first tap or
 * key press. A lost WebGL picture restarts the level from the campaign's
 * checkpoint on the canvas renderer, with nothing of the save lost.
 *
 * Training (#95): in the Training mode the room's lessons are listed under the
 * picture, each ticked when the hero does its move (read from the action the
 * engine reports), stored per profile; reaching the door starts the room again.
 * Help in the pause menu shows the controls of the device in use from the
 * player's bindings. Important sound effects can be shown as short text. The
 * system Back (Android) pauses play, closes the pause menu or leaves full
 * screen before it ever leaves the game.
 */
import { onBack, type GameViewProps } from '@ludexa/game-sdk';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { toCampaignAction } from '../campaign/actions';
import { MAX_TIME_EXTENSIONS, TIME_EXTENSION_MS, timeExtensionsOf, type CampaignAction, type CampaignState } from '../campaign/engine';
import { HIGHEST_LEVEL_SETTING, readHighestLevel } from '../campaign/mode-settings';
import { campaignNewGameQuestion, formatCampaignTime } from '../campaign/resume-line';
import { LESSONS, lessonFor, readLessons, TRAINING_DONE_SETTING, TRAINING_LESSONS_SETTING, trainingComplete } from '../campaign/training';
import { controlNames, fillControls } from '../input/controls-guide';
import { activePack, type PackChoice } from '../content/active-pack';
import { PRACTICE_PACK_ID, practicePackManifest, practicePackSource } from '../content/bundled';
import { personalPackSource, sharedPersonalStore } from '../content/personal';
import type { PackSource } from '../runtime/pack';
import { createInputCore, type InputCore } from '../input/core';
import { controlsMetrics, heroContext, TouchController, type HeroContext } from '../input/touch-controller';
import { withoutPositions } from '../input/touch-layout';
import { BINDINGS_SETTING, parseBindings, serializeBindings, type KeyBindings } from '../input/bindings';
import { keyLabel } from '../input/key-labels';
import { attachGamepad, browserGamepadEnv, moveInMenu } from '../input/gamepad';
import { attachKeyboard } from '../input/keyboard';
import { clearInputOnLifecycle } from '../input/lifecycle';
import { createAdventureRuntime } from '../runtime/adapter';
import { ENGINE_VERSION } from '../runtime/engine-version';
import { mountLegacySession } from '../runtime/legacy-runtime';
import { preparePack } from '../runtime/pack';
import type { AdventureRuntime } from '../runtime/adapter';
import { guessDevice } from './HelpPanel';
import { PauseMenu } from './PauseMenu';
import { CUE_MS, cueFor } from './sound-cues';
import { stageBelowPx, STAGE_CSS, STAGE_RESERVED_PX, stageBoxStyle } from './stage';
import { createWakeLock, enterFullscreen, exitFullscreen } from './screen';
import { useStageFit } from './useStageFit';
import { TOP_ROW_PX, useControlsPlacement } from './useControlsPlacement';
import { useLayoutMap } from './ControlsEditor';
import { usePadSettings } from './usePadSettings';
import { useTouchControls } from './useTouchControls';
import { audioMixOf, flashingReduced } from './presentation';
import { usePresentation } from './usePresentation';

/** The practice pack (bundled) and the owner's import (this device), as pack choices (#96). */
const PACKS = {
  practice: async (): Promise<PackChoice> => ({ manifest: await practicePackManifest(), source: practicePackSource }),
  personal: async (): Promise<PackChoice | null> => {
    const store = sharedPersonalStore();
    const manifest = await store.manifest();
    return manifest ? { manifest, source: async () => personalPackSource(manifest, store) } : null;
  },
};

type Phase = { kind: 'loading' } | { kind: 'playing' } | { kind: 'recovering' } | { kind: 'error'; message: string } | { kind: 'needsContent'; packId: string; version: string };

export default function GameView({ state, dispatch, services, theme, manifest, onExit, onNewGame, saveStatus, save }: GameViewProps<CampaignState, CampaignAction>): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [paused, setPaused] = useState(false);
  const [bindings, setBindingsState] = useState<KeyBindings>(() => parseBindings(services.settings.get<unknown>(BINDINGS_SETTING, null)));
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const playing = useRef(false);
  const control = useRef<{ runtime: AdventureRuntime; pause: () => void; resume: () => void; syncClock: () => void } | null>(null);
  const layout = useLayoutMap();
  const [core, setCore] = useState<InputCore | null>(null);
  const tc = useTouchControls(services.settings);
  const pad = usePadSettings(services.settings);
  const padRef = useRef(pad);
  padRef.current = pad;
  const touch = tc.touch;
  const pres = usePresentation(services.settings);
  const hud = useRef<HTMLParagraphElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const fitBox = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenRefused, setFullscreenRefused] = useState(false);
  // Full screen has no app bar: only the touch controls' top row (or a margin) is reserved.
  const baseReserved = fullscreen ? (touch ? 72 : 16) : STAGE_RESERVED_PX;
  // Touch controls beside or below the picture, whichever leaves it larger (#188).
  const metrics = controlsMetrics(tc.layout, touch && !tc.hidden && tc.layout.style !== 'gestures');
  const below = stageBelowPx(touch);
  const placement = useControlsPlacement(touch && state.status === 'playing', metrics, baseReserved - TOP_ROW_PX + below);
  const fit = useStageFit(fitBox, placement === 'below' ? below + metrics.rowHeight + 8 : below, fullscreen ? 8 : null);
  // The campaign's latest level start, for a recovery after a lost picture (#94).
  const latest = useRef(state);
  latest.current = state;
  const [editing, setEditing] = useState(false);
  const [context, setContext] = useState<HeroContext>('moving');
  const rendererFor = useRef<'auto' | 'canvas'>('auto');
  const entry = useRef({
    level: state.level,
    health: state.health,
    maxHealth: state.maxHealth,
    elapsedMs: state.elapsedMs,
    clockStarted: state.clockStarted,
    rules: state.rules,
    contentPackId: state.contentPackId,
    contentVersion: state.contentVersion,
    mode: state.mode,
  });
  const servicesRef = useRef(services);
  servicesRef.current = services;
  const finished = state.status !== 'playing';
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const training = state.mode === 'training';
  const trainingRef = useRef(training);
  trainingRef.current = training;
  const [lessons, setLessons] = useState<ReadonlySet<string>>(() => readLessons(services.settings));
  const lessonsRef = useRef(lessons);
  lessonsRef.current = lessons;
  const [roomAgain, setRoomAgain] = useState(false);
  const [cue, setCue] = useState<string | null>(null);
  /** The server's game, by title, when this campaign still plays the practice levels (#187). */
  const [practiceOffer, setPracticeOffer] = useState<string | null>(null);
  const [switchQuestion, setSwitchQuestion] = useState<string | null>(null);
  const cuesOn = useRef(false);

  useEffect(() => {
    if (finished) return;
    const container = host.current;
    if (!container) return;
    let packSource: (() => Promise<PackSource>) | null = null;
    const runtime = createAdventureRuntime({
      container,
      loadPack: async () => {
        if (!packSource) throw new Error('no pack chosen');
        return preparePack(await packSource());
      },
      mount: mountLegacySession,
    });
    const input = createInputCore();
    runtime.setInput(input);
    setCore(input);
    let ready = false;
    let isPaused = false;
    // The campaign's clock as last copied in; the runtime's only moves forward from it.
    let synced = { elapsedMs: entry.current.elapsedMs, clockStarted: entry.current.clockStarted };
    const syncClock = () => {
      const snap = runtime.snapshot();
      if (!snap) return;
      if (snap.elapsedMs <= synced.elapsedMs && snap.clockStarted === synced.clockStarted) return;
      synced = { elapsedMs: Math.max(synced.elapsedMs, snap.elapsedMs), clockStarted: synced.clockStarted || snap.clockStarted };
      void dispatchRef.current({ type: 'clockSynced', ...synced });
    };
    const pause = () => {
      if (!ready || isPaused || runtime.destroyed) return;
      isPaused = true;
      playing.current = false;
      input.suspend('pause');
      runtime.pause();
      syncClock();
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
    control.current = { runtime, pause, resume, syncClock };
    const detachKeyboard = attachKeyboard({ surface: container, core: input, bindings: () => bindingsRef.current, active: () => playing.current });
    // The controller (#89): drives the hero while playing, moves through the pause menu
    // otherwise; losing the selected controller pauses.
    const padSource = attachGamepad({
      core: input,
      env: browserGamepadEnv(),
      bindings: () => padRef.current.bindings,
      deadZone: () => padRef.current.deadZone,
      active: () => playing.current,
      onDisconnect: () => pause(),
      onMenu: (move) => moveInMenu(container.parentElement?.querySelector<HTMLElement>('[data-pause-menu]') ?? null, move, resume),
    });
    // Browsers keep sound suspended until a tap or key press: start it on the first one.
    const unlock = () => runtime.unlockAudio();
    container.addEventListener('pointerdown', unlock, true);
    container.addEventListener('keydown', unlock, true);
    const offPause = input.onEdge((edge) => {
      if (edge === 'pause') pause();
    });
    const detachLifecycle = clearInputOnLifecycle(window, document, input, () => pause());
    let lastLevel = Number.POSITIVE_INFINITY;
    let cueTimer = 0;
    const off = runtime.subscribe((event) => {
      if (event.type === 'ready') {
        ready = true;
        playing.current = true;
        setPhase({ kind: 'playing' });
        container.focus({ preventScroll: true });
      } else if (event.type === 'fatalError') setPhase({ kind: 'error', message: event.detail });
      else if (event.type === 'graphicsLost') {
        // Restart the level on the canvas renderer from the campaign's checkpoint (the start of
        // this level, with the clock as last synced): the save is untouched.
        ready = false;
        playing.current = false;
        rendererFor.current = 'canvas';
        setPhase({ kind: 'recovering' });
        const s = latest.current;
        void runtime.start({
          timed: s.rules.timeLimitMs !== null,
          timeLimitMs: s.rules.timeLimitMs ?? undefined,
          strength: s.rules.guardStrength,
          checkpoint: { level: s.level <= lastLevel ? s.level : 1, health: s.health, maxHealth: s.maxHealth, elapsedMs: Math.max(synced.elapsedMs, s.elapsedMs), clockStarted: synced.clockStarted || s.clockStarted },
          renderer: 'canvas',
        });
      }
      if (event.type === 'sound') {
        const text = cuesOn.current ? cueFor(event.key) : null;
        if (text) {
          setCue(text);
          window.clearTimeout(cueTimer);
          cueTimer = window.setTimeout(() => setCue(null), CUE_MS);
        }
        return;
      }
      // Training (#95): the door starts the room again; nothing is scored, no level is unlocked.
      if (trainingRef.current && event.type === 'levelCompleted') {
        syncClock();
        setRoomAgain(true);
        void runtime.start({ timed: false, strength: entry.current.rules.guardStrength, checkpoint: { level: 1, health: null, maxHealth: entry.current.maxHealth, elapsedMs: synced.elapsedMs, clockStarted: false }, renderer: rendererFor.current });
        return;
      }
      const action = toCampaignAction(event, lastLevel);
      if (!action) return;
      syncClock();
      void dispatchRef.current(action);
      // A level reached in a campaign that counts unlocks it for Practice.
      if (action.type === 'levelCompleted' && entry.current.rules.credit) {
        const settings = servicesRef.current.settings;
        if (action.nextLevel > readHighestLevel(settings)) void settings.set(HIGHEST_LEVEL_SETTING, action.nextLevel);
      }
      if (action.type === 'campaignCompleted') runtime.destroy();
    });
    const clockTimer = window.setInterval(() => {
      if (playing.current) syncClock();
    }, 5000);
    void activePack(entry.current, entry.current.mode, PACKS)
      .then((choice) => {
        if (runtime.destroyed) return;
        // A campaign plays only with the content it was started with; its save is kept either way.
        if (choice.kind === 'needsContent') {
          runtime.destroy();
          setPhase({ kind: 'needsContent', packId: choice.packId, version: choice.version });
          return;
        }
        const { manifest } = choice.pack;
        packSource = choice.pack.source;
        // A campaign started on the practice levels before the game files arrived keeps
        // playing them; say so and offer the full game (#187). Training is always practice.
        if (manifest.contentPackId === PRACTICE_PACK_ID && entry.current.mode !== 'training') {
          void PACKS.personal()
            .then((personal) => {
              if (personal && !runtime.destroyed) setPracticeOffer(personal.manifest.title?.trim() || 'The full game');
            })
            .catch(() => undefined);
        }
        // Which pack plays, for the checks that play the game (an id, never a file's content).
        container.setAttribute('data-pack', manifest.contentPackId);
        lastLevel = Math.max(...manifest.levels.map((l) => l.number));
        const { level, health, maxHealth, elapsedMs, clockStarted } = entry.current;
        // The rules as they are now: time the player added before the pack loaded counts (#205).
        const { rules } = latest.current;
        void dispatchRef.current({ type: 'contentBound', contentPackId: manifest.contentPackId, contentVersion: manifest.contentVersion, engineVersion: ENGINE_VERSION });
        return runtime.start({
          timed: rules.timeLimitMs !== null,
          timeLimitMs: rules.timeLimitMs ?? undefined,
          strength: rules.guardStrength,
          checkpoint: { level: level <= lastLevel ? level : 1, health, maxHealth, elapsedMs, clockStarted },
          renderer: rendererFor.current,
        });
      })
      .catch((error: unknown) => {
        if (!runtime.destroyed) setPhase({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      window.clearInterval(clockTimer);
      window.clearTimeout(cueTimer);
      if (!runtime.destroyed) syncClock();
      playing.current = false;
      control.current = null;
      setCore(null);
      off();
      offPause();
      container.removeEventListener('pointerdown', unlock, true);
      container.removeEventListener('keydown', unlock, true);
      detachKeyboard();
      padSource.dispose();
      detachLifecycle();
      input.clear('exit');
      runtime.destroy();
    };
  }, [finished]);

  // A lesson done in the training room (#95), kept per profile on this device.
  const learn = useCallback((id: string) => {
    const next = new Set(lessonsRef.current).add(id);
    lessonsRef.current = next;
    setLessons(next);
    const settings = servicesRef.current.settings;
    void settings.set(TRAINING_LESSONS_SETTING, LESSONS.filter((l) => next.has(l.id)).map((l) => l.id));
    if (trainingComplete(next)) void settings.set(TRAINING_DONE_SETTING, true);
  }, []);

  // The touch buttons' labels follow the hero (Jump, Climb or Block; Action, Grab or Strike).
  const live = phase.kind === 'playing' && !paused && !finished;
  // Where the hero is (level, room, block, action) is also written on the stage as data
  // attributes, for the browser and Android checks that play the game; never a secret.
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      const snap = control.current?.runtime.snapshot() ?? null;
      const probe = snap?.probe ?? null;
      if (touch) setContext(heroContext(probe?.action));
      const el = host.current;
      if (!el) return;
      el.setAttribute('data-clock-ms', String(snap?.elapsedMs ?? 0));
      el.setAttribute('data-renderer', snap?.renderer ?? '');
      el.setAttribute('data-audio', snap?.audioState ?? '');
      el.setAttribute('data-hero-action', probe?.action ?? '');
      if (trainingRef.current) {
        const lesson = lessonFor(probe?.action);
        if (lesson && !lessonsRef.current.has(lesson.id)) learn(lesson.id);
      }
      el.setAttribute('data-hero', probe ? JSON.stringify({ level: probe.level, room: probe.room, x: probe.blockX, alive: probe.alive }) : '');
      const line = hud.current;
      if (line) {
        const elapsed = snap?.elapsedMs ?? 0;
        const limit = latest.current.rules.timeLimitMs;
        const time = limit === null ? `${formatCampaignTime(elapsed)} played` : `${formatCampaignTime(limit - elapsed)} left`;
        line.textContent = `Level ${probe?.level ?? entry.current.level} · ${time}`;
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [touch, live, learn]);

  // The wake lock is held only while the game is actively playing (#94).
  const wake = useRef<ReturnType<typeof createWakeLock> | null>(null);
  useEffect(() => {
    const lock = createWakeLock();
    wake.current = lock;
    return () => lock.dispose();
  }, []);
  useEffect(() => {
    wake.current?.set(live);
  }, [live]);
  useEffect(() => {
    const el = region.current;
    const onChange = () => setFullscreen(document.fullscreenElement !== null && document.fullscreenElement === el);
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      // Leaving the game leaves full screen too.
      if (el && document.fullscreenElement === el) void exitFullscreen();
    };
  }, []);
  const toggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement) {
      await exitFullscreen();
      return;
    }
    const ok = await enterFullscreen(region.current);
    setFullscreenRefused(!ok);
  }, []);

  cuesOn.current = pres.value.soundCues;
  // The system Back (#95): leave full screen, else pause play, else close the pause menu.
  // Only a Back none of these applies to (the game ended, or never started) leaves the game.
  const backState = useRef({ fullscreen, live, paused, editing });
  backState.current = { fullscreen, live, paused, editing };
  useEffect(
    () =>
      onBack(window, () => {
        const b = backState.current;
        if (b.editing) {
          setEditing(false);
          return true;
        }
        if (b.fullscreen) {
          void exitFullscreen();
          return true;
        }
        if (b.live) {
          control.current?.pause();
          return true;
        }
        if (b.paused && control.current) {
          control.current.resume();
          return true;
        }
        return false;
      }),
    [],
  );

  // Sound and flashing (#93), re-applied when a new runtime starts.
  const mix = audioMixOf(pres.value);
  const reduced = flashingReduced(pres.value, pres.deviceReducedMotion);
  useEffect(() => {
    control.current?.runtime.setAudio(mix);
    control.current?.runtime.setReducedFlashing(reduced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core, mix.muted, mix.music, mix.effects, reduced]);

  // Classic gestures (#88): the runtime reads the original screen regions only while that
  // style is chosen and the touch controls are not hidden; the visible controls are then
  // not drawn, so one touch is never read twice. Re-applied when a new runtime starts.
  const gestures = touch && !tc.hidden && tc.layout.style === 'gestures';
  useEffect(() => {
    control.current?.runtime.setClassicGestures(gestures);
  }, [core, gestures]);

  // Time the player added (#205): the running session reads the limit live, so the engine's
  // countdown follows at once. Re-applied when a new runtime starts.
  const timeLimitMs = state.rules.timeLimitMs;
  useEffect(() => {
    if (timeLimitMs !== null) control.current?.runtime.setTimeLimit(timeLimitMs);
  }, [core, timeLimitMs]);
  const extensions = timeExtensionsOf(timeLimitMs);
  const canAddTime = state.status === 'playing' && extensions !== null && extensions < MAX_TIME_EXTENSIONS;
  const addTime = useCallback(() => {
    control.current?.syncClock();
    void dispatchRef.current({ type: 'timeAdded', ms: TIME_EXTENSION_MS });
  }, []);

  const changeBindings = useCallback(
    (next: KeyBindings) => {
      setBindingsState(next);
      void services.settings.set(BINDINGS_SETTING, serializeBindings(next));
    },
    [services.settings],
  );
  const restartLevel = useCallback(() => {
    control.current?.syncClock();
    control.current?.runtime.restartLevel();
    control.current?.resume();
  }, []);
  const newCampaign = useCallback(() => {
    control.current?.syncClock();
    onNewGame?.();
  }, [onNewGame]);
  const saveAndExit = useCallback(async () => {
    control.current?.syncClock();
    const ok = save ? await save() : true;
    if (ok) onExit?.();
    return ok;
  }, [save, onExit]);
  const device = guessDevice(typeof window === 'undefined' ? undefined : window, touch);
  const names = controlNames(device, { keys: bindings, pad: pad.bindings, keyLabel: (code) => keyLabel(code, layout) });
  const nextLesson = LESSONS.find((l) => l.required && !lessons.has(l.id)) ?? null;
  const hint = `${keyLabel(bindings.left[0] ?? 'ArrowLeft', layout)} and ${keyLabel(bindings.right[0] ?? 'ArrowRight', layout)} move, ${keyLabel(bindings.action[0] ?? 'ShiftLeft', layout)} for action, Esc pauses.`;

  const c = theme.colors;
  const stage = (
    <div ref={fitBox} style={{ ...stageBoxStyle, ...(fullscreen ? { width: '100%', maxWidth: 'none' } : null), display: phase.kind === 'error' || phase.kind === 'needsContent' || finished ? 'none' : 'block' }}>
      <style>{STAGE_CSS}</style>
      <div
        data-stage-fit
        data-stage-scale={fit ? String(Math.round(fit.scale * 100) / 100) : ''}
        data-stage-integer={fit ? String(fit.integer) : ''}
        style={{ position: 'relative', width: fit && fit.width > 0 ? fit.width : '100%', marginInline: 'auto' }}
      >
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
      {pres.value.retroScreen && (
        <div
          aria-hidden
          data-retro-screen
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0) 0, rgba(0, 0, 0, 0) 2px, rgba(0, 0, 0, 0.28) 3px, rgba(0, 0, 0, 0) 4px)' }}
        />
      )}
      {paused && !editing && (
        <PauseMenu
          theme={theme}
          bindings={bindings}
          onBindingsChange={changeBindings}
          gamepad={{ bindings: pad.bindings, onChange: pad.setBindings, deadZone: pad.deadZone, onDeadZoneChange: pad.setDeadZone }}
          onResume={() => control.current?.resume()}
          onExit={onExit}
          saveStatus={saveStatus}
          onSaveAndExit={onExit && save ? saveAndExit : undefined}
          presentation={{ value: pres.value, onChange: pres.change, deviceReducedMotion: pres.deviceReducedMotion }}
          onRestartLevel={restartLevel}
          onAddTime={canAddTime ? addTime : undefined}
          clockLine={timeLimitMs === null ? undefined : `${formatCampaignTime(Math.max(0, timeLimitMs - state.elapsedMs))} left on the clock.`}
          addTimeNote={
            extensions === 0
              ? 'The campaign still counts as finished, but no longer for Time to spare.'
              : `You have added ${(extensions ?? 0) * 15} minutes so far.`
          }
          restartNote={state.rules.credit ? 'The campaign clock keeps the time you have played.' : training ? 'Training restarts are free.' : 'Practice restarts are free.'}
          onNewCampaign={onNewGame ? newCampaign : undefined}
          newCampaignQuestion={campaignNewGameQuestion(state) ?? undefined}
          fullscreen={{ active: fullscreen, refused: fullscreenRefused, toggle: () => void toggleFullscreen() }}
          help={{ keys: bindings, pad: pad.bindings, layout, device }}
          touch={
            touch
              ? {
                  layout: tc.layout,
                  onChange: tc.setLayout,
                  physical: tc.physical,
                  onPhysicalChange: tc.setPhysical,
                  onMoveControls: tc.layout.style === 'gestures' || tc.hidden ? undefined : () => setEditing(true),
                }
              : undefined
          }
        />
      )}
      </div>
    </div>
  );
  const button = { minHeight: 48, padding: '0 16px', background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8 } as const;
  return (
    <div
      ref={region}
      data-game="retro-adventure"
      data-fullscreen={fullscreen ? 'true' : 'false'}
      role="region"
      aria-label={manifest.name}
      style={{
        background: c.ground,
        color: c.text,
        minHeight: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        // Notches, rounded corners and the gesture bar never cover the picture or the controls.
        paddingTop: 'max(8px, env(safe-area-inset-top))',
        paddingRight: 'max(8px, env(safe-area-inset-right))',
        paddingBottom: 'max(8px, env(safe-area-inset-bottom))',
        paddingLeft: 'max(8px, env(safe-area-inset-left))',
      }}
    >
      {editing && (
        <div role="region" aria-label="Move touch controls" data-touch-editor style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, width: '100%', }}>
          <p style={{ margin: 0, flex: 1, minWidth: 200 }}>Drag the direction pad and the Jump and Action buttons to where your thumbs rest.</p>
          <button type="button" onClick={() => tc.setLayout(withoutPositions(tc.layout, tc.key))} style={{ ...button, background: c.surface, color: c.text, border: `1px solid ${c.muted}` }}>
            Reset positions
          </button>
          <button type="button" onClick={() => setEditing(false)} style={button}>
            Done
          </button>
        </div>
      )}
      {touch && tc.offer && !editing && (
        <div role="status" data-touch-offer style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, width: '100%', }}>
          <p style={{ margin: 0, flex: 1, minWidth: 200 }}>A keyboard or controller is in use. Hide the touch controls?</p>
          <button type="button" onClick={() => tc.answerOffer(true)} style={button}>
            Hide touch controls
          </button>
          <button type="button" onClick={() => tc.answerOffer(false)} style={{ ...button, background: c.surface, color: c.text, border: `1px solid ${c.muted}` }}>
            Keep them
          </button>
        </div>
      )}
      {touch && !finished ? (
        <TouchController
          core={core}
          theme={theme}
          context={context}
          enabled={live}
          vibrate={(ms) => services.vibrate(ms)}
          layout={tc.layout}
          layoutKey={tc.key}
          editing={editing}
          onLayoutChange={tc.setLayout}
          hidden={tc.hidden}
          onShow={tc.show}
          placement={placement}
        >
          {stage}
        </TouchController>
      ) : (
        stage
      )}
      {training && !finished && phase.kind === 'playing' && (
        <section aria-label="Training" data-training style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <p role="status" data-lesson-next={nextLesson?.id ?? 'done'} style={{ margin: 0, fontWeight: 600 }}>
            {nextLesson
              ? `${nextLesson.title}: ${fillControls(nextLesson.how, names)}`
              : 'Training done: you learned every move this room can teach. Start a Classic or Relaxed campaign from the library when you are ready.'}
          </p>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', color: c.muted }}>
            {LESSONS.map((l) => (
              <li key={l.id} data-lesson={l.id} data-done={lessons.has(l.id) ? 'true' : 'false'}>
                <span aria-hidden>{lessons.has(l.id) ? '✓ ' : '○ '}</span>
                {l.title}
                <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{lessons.has(l.id) ? ', done' : l.required ? ', to do' : ', read only here'}</span>
              </li>
            ))}
          </ul>
          {roomAgain && <p style={{ margin: 0, color: c.muted }}>You reached the door. The room starts again: nothing here is scored.</p>}
        </section>
      )}
      <p role="status" aria-live="polite" data-sound-cue style={{ margin: 0, minHeight: '1.4em', display: pres.value.soundCues && live ? 'block' : 'none' }}>
        {cue ?? ''}
      </p>
      <p ref={hud} data-hud style={{ margin: 0, fontVariantNumeric: 'tabular-nums', display: pres.value.hud && live ? 'block' : 'none' }} />
      <p id="adventure-keys-hint" style={{ margin: 0, color: c.muted, fontSize: 14, display: phase.kind === 'playing' && !finished && !touch ? 'block' : 'none' }}>
        {hint}
      </p>
      {practiceOffer && !finished && !editing && onNewGame && (
        <div role="status" data-practice-offer style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, width: '100%' }}>
          <p style={{ margin: 0, flex: 1, minWidth: 200 }}>{switchQuestion ?? `You're on the practice levels. ${practiceOffer} is ready on this device.`}</p>
          {switchQuestion === null ? (
            <button
              type="button"
              onClick={() => {
                const question = campaignNewGameQuestion(state);
                if (question) setSwitchQuestion(question);
                else newCampaign();
              }}
              style={button}
            >
              Start {practiceOffer}
            </button>
          ) : (
            <>
              <button type="button" onClick={() => setSwitchQuestion(null)} style={{ ...button, background: c.surface, color: c.text, border: `1px solid ${c.muted}` }}>
                Keep practising
              </button>
              <button type="button" onClick={newCampaign} style={button}>
                Start {practiceOffer}
              </button>
            </>
          )}
        </div>
      )}
      {phase.kind === 'loading' && !finished && <p role="status">Loading…</p>}
      {phase.kind === 'recovering' && (
        <p role="status" data-recovering>
          The picture was lost. Restarting this level…
        </p>
      )}
      {phase.kind === 'needsContent' && (
        <div role="alert" data-needs-content style={{ textAlign: 'center', maxWidth: 560 }}>
          <p>
            This campaign was played with other game files (“{phase.packId}”, version {phase.version}), which are not on this device. Your saved campaign is kept. Import those files to go on with it, or start a new campaign.
          </p>
          {onExit && (
            <button type="button" onClick={onExit} style={button}>
              Back to library
            </button>
          )}
        </div>
      )}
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
          <p>{state.status === 'won' ? (state.contentPackId === null || state.contentPackId === PRACTICE_PACK_ID ? 'You finished the practice levels.' : 'You finished the campaign.') : 'Time ran out.'}</p>
          {!state.rules.credit && state.status === 'won' && <p style={{ color: c.muted, margin: 0 }}>Practice runs do not count as a finished campaign.</p>}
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
