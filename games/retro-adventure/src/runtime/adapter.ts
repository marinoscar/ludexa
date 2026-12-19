/**
 * The typed adapter between a view and the legacy runtime (#83, spec §4.4).
 * One adapter per mounted view; each `start` is a new generation with its own
 * legacy session, and only the current generation's events reach listeners.
 * `destroy` is idempotent and leaves nothing of any generation running.
 */
import { DEFAULT_TIME_LIMIT_MS, type InputReader, type LegacyConfig, type LegacyEvent } from './host';
import type { AudioState, LegacyProbe, LegacySession, MountOptions } from './legacy-runtime';
import type { PreparedPack } from './pack';
import { clampMix, DEFAULT_MIX, type AudioMix } from './sound-mix';
import type { RuntimeCheckpoint, RuntimeEvent, RuntimeEventPayload, RuntimeListener } from './runtime-events';

export interface StartOptions {
  readonly checkpoint: RuntimeCheckpoint;
  /** Classic: the campaign clock counts down. */
  readonly timed: boolean;
  /** The countdown's length (#205); default 60 minutes. `setTimeLimit` changes it while the session runs. */
  readonly timeLimitMs?: number;
  /** Guard strength 0–100. */
  readonly strength?: number;
  /** 'canvas' after a lost WebGL picture (#94); default 'auto' (WebGL where it works). */
  readonly renderer?: 'auto' | 'canvas';
}

export interface RuntimeViewport {
  readonly width: number;
  readonly height: number;
}

/** Music and effects volumes (0–1) and mute (#93). */
export type RuntimeAudio = AudioMix;

export interface RuntimeSnapshot {
  readonly sessionId: string;
  readonly generation: number;
  readonly paused: boolean;
  readonly elapsedMs: number;
  /** Whether the campaign clock has started (#90). */
  readonly clockStarted: boolean;
  readonly probe: LegacyProbe | null;
  /** What the view last set; reapplied to every generation (#94 uses them). */
  readonly viewport: RuntimeViewport | null;
  readonly audio: RuntimeAudio;
  /** The session's audio context (#94). */
  readonly audioState: AudioState;
  /** The renderer Phaser chose (#94). */
  readonly renderer: 'webgl' | 'canvas' | null;
}

export interface AdventureRuntime {
  readonly sessionId: string;
  readonly generation: number;
  readonly destroyed: boolean;
  /** Start (or restart) play at a checkpoint: a new generation. Resolves when it runs, or quietly if superseded. */
  start(options: StartOptions): Promise<void>;
  setInput(reader: InputReader): void;
  setViewport(viewport: RuntimeViewport): void;
  /** Music and effects volumes and mute (#93); applied to the running session and the next. */
  setAudio(audio: RuntimeAudio): void;
  /** While on, the engine draws none of its full-screen flashes (#93). Read live. */
  setReducedFlashing(on: boolean): void;
  /** The countdown's length (#205), read live by the running session: time the player added takes effect at once. */
  setTimeLimit(ms: number): void;
  /** Restart the current level at its entry state; the campaign clock goes on (#93). */
  restartLevel(): void;
  /** Start sound after a tap or key press (#94). */
  unlockAudio(): void;
  /** Whether the original screen-region gestures drive the hero (#88's Classic gestures style). Off by default. */
  setClassicGestures(on: boolean): void;
  pause(): void;
  resume(): void;
  snapshot(): RuntimeSnapshot | null;
  subscribe(listener: RuntimeListener): () => void;
  destroy(): void;
}

export interface AdventureRuntimeOptions {
  readonly container: HTMLElement;
  /** The pack to play, prepared once per adapter. */
  readonly loadPack: () => Promise<PreparedPack>;
  /** The legacy mount (tests replace it). */
  readonly mount: (options: MountOptions) => Promise<LegacySession>;
  readonly sessionId?: string;
}

const NO_INPUT: InputReader = { held: () => false, consume: () => false };
let sessions = 0;

export function createAdventureRuntime(options: AdventureRuntimeOptions): AdventureRuntime {
  const sessionId = options.sessionId ?? `adventure-${(sessions += 1)}`;
  const listeners = new Set<RuntimeListener>();
  let generation = 0;
  let destroyed = false;
  let session: LegacySession | null = null;
  let input: InputReader = NO_INPUT;
  let pausedWanted = false;
  let classicGestures = false;
  let viewport: RuntimeViewport | null = null;
  let audio: RuntimeAudio = DEFAULT_MIX;
  let reducedFlashing = false;
  let timeLimitMs = DEFAULT_TIME_LIMIT_MS;
  let pack: Promise<PreparedPack> | null = null;

  const emit = (gen: number, payload: RuntimeEventPayload) => {
    if (destroyed || gen !== generation) return;
    const event = { ...payload, sessionId, generation: gen } as RuntimeEvent;
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // A listener's error never reaches the runtime.
      }
    }
  };

  const forward = (gen: number, start: StartOptions) => (event: LegacyEvent) => {
    switch (event.type) {
      case 'levelStarted':
        emit(gen, event);
        emit(gen, {
          type: 'checkpoint',
          checkpoint: { level: event.level, health: start.checkpoint.level === event.level ? start.checkpoint.health : null, maxHealth: event.maxHealth, elapsedMs: session?.clock.elapsedMs() ?? 0, clockStarted: session?.clock.started ?? false },
        });
        return;
      case 'levelCompleted':
      case 'died':
      case 'campaignCompleted':
      case 'timerExpired':
        emit(gen, event);
        return;
      case 'assetMissing':
        emit(gen, { type: 'recoverableError', code: 'asset_missing', detail: event.path });
        return;
      default:
        return;
    }
  };

  const stopSession = () => {
    const current = session;
    session = null;
    current?.destroy();
  };

  const runtime: AdventureRuntime = {
    sessionId,
    get generation() {
      return generation;
    },
    get destroyed() {
      return destroyed;
    },

    async start(start) {
      if (destroyed) return;
      generation += 1;
      const gen = generation;
      stopSession();
      if (start.timeLimitMs !== undefined) runtime.setTimeLimit(start.timeLimitMs);
      let prepared: PreparedPack;
      try {
        pack ??= options.loadPack();
        prepared = await pack;
      } catch (error) {
        pack = null;
        emit(gen, { type: 'fatalError', code: 'pack_failed', detail: message(error) });
        return;
      }
      if (destroyed || gen !== generation) return;
      const { checkpoint } = start;
      const config: LegacyConfig = {
        level: checkpoint.level,
        maxHealth: checkpoint.maxHealth,
        health: checkpoint.health,
        strength: start.strength ?? 100,
        clockStarted: checkpoint.clockStarted,
        autoStart: true,
        entryState: 'Game',
      };
      let mounted: LegacySession;
      try {
        mounted = await options.mount({
          container: options.container,
          pack: prepared,
          config,
          timed: start.timed,
          timeLimitMs: () => timeLimitMs,
          elapsedMs: checkpoint.elapsedMs,
          input: { held: (a) => input.held(a), consume: (a) => input.consume(a), beginTick: () => input.beginTick?.() },
          classicGestures: () => classicGestures,
          audio,
          reducedFlashing: () => reducedFlashing,
          renderer: start.renderer ?? 'auto',
          onGraphicsLost: () => emit(gen, { type: 'graphicsLost' }),
          onSound: (key) => emit(gen, { type: 'sound', key }),
          onEvent: (event) => forward(gen, start)(event),
        });
      } catch (error) {
        emit(gen, { type: 'fatalError', code: 'mount_failed', detail: message(error) });
        return;
      }
      if (destroyed || gen !== generation) {
        mounted.destroy();
        return;
      }
      session = mounted;
      if (pausedWanted) mounted.pause();
      emit(gen, { type: 'ready' });
    },

    setInput(reader) {
      input = reader;
    },
    setViewport(next) {
      viewport = next;
    },
    setClassicGestures(on) {
      classicGestures = on;
    },
    setAudio(next) {
      audio = clampMix(next);
      session?.setAudio(audio);
    },
    setReducedFlashing(on) {
      reducedFlashing = on;
    },
    setTimeLimit(ms) {
      if (Number.isFinite(ms) && ms > 0) timeLimitMs = ms;
    },
    restartLevel() {
      if (destroyed || !session) return;
      session.restartLevel();
    },
    unlockAudio() {
      if (!destroyed) session?.unlockAudio();
    },
    pause() {
      pausedWanted = true;
      session?.pause();
    },
    resume() {
      pausedWanted = false;
      session?.resume();
    },
    snapshot() {
      if (destroyed || !session) return null;
      return { sessionId, generation, paused: session.paused, elapsedMs: session.clock.elapsedMs(), clockStarted: session.clock.started, probe: session.probe(), viewport, audio, audioState: session.audioState(), renderer: session.renderer() };
    },
    subscribe(listener) {
      if (destroyed) return () => undefined;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      generation += 1;
      listeners.clear();
      stopSession();
      input = NO_INPUT;
    },
  };
  return runtime;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
