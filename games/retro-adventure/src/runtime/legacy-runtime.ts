/**
 * Mounts one legacy session in a container (ADR §4): a Phaser game of its own,
 * a PrinceJS namespace of its own, timers that pause with the game, assets
 * served from a prepared pack, and a `destroy()` that leaves nothing running.
 */
import { bridgeLoader, type BridgeGame } from './loader-bridge';
import { createHost, createActiveClock, type ActiveClock, type InputReader, type LegacyConfig, type LegacyEvent } from './host';
import { INERT_CACHE, loadLegacyLibraries, releaseGameReferences, type LegacyLibraries } from './legacy';
import type { PreparedPack } from './pack';
import { createScheduler, type PausableScheduler } from './scheduler';
import { DEFAULT_MIX, isMusicPath, mixSounds, type AudioMix, type SoundManagerLike, type SoundMixer } from './sound-mix';

/** The upstream's legacy states, in the order it registers them. */
export const LEGACY_STATES = ['Boot', 'Preloader', 'Game', 'Title', 'EndTitle', 'Credits', 'Cutscene'] as const;

export type Renderer = 'auto' | 'canvas';
export type AudioState = 'none' | 'suspended' | 'running' | 'closed';

export interface MountOptions {
  readonly container: HTMLElement;
  readonly pack: PreparedPack;
  readonly config: LegacyConfig;
  readonly input: InputReader;
  readonly timed: boolean;
  /** The countdown's length, read live (#205); default 60 minutes. */
  readonly timeLimitMs?: () => number;
  readonly onEvent: (event: LegacyEvent) => void;
  /** Campaign milliseconds already played (a resumed campaign). */
  readonly elapsedMs?: number;
  readonly renderer?: Renderer;
  readonly classicGestures?: () => boolean;
  /** The player's music and effects volumes at mount (#93); `setAudio` changes them later. */
  readonly audio?: AudioMix;
  /** Called once if the WebGL picture is lost (#94); the session pauses itself first. */
  readonly onGraphicsLost?: () => void;
  /** Each sound effect's key as it starts (#95, sound text cues); never music. */
  readonly onSound?: (key: string) => void;
  /** Read live (#93): while true, the engine's full-screen flashes are not drawn. */
  readonly reducedFlashing?: () => boolean;
  /** For tests: an already-loaded Phaser and factory. */
  readonly libraries?: LegacyLibraries;
}

export interface LegacySession {
  readonly clock: ActiveClock;
  readonly paused: boolean;
  readonly destroyed: boolean;
  pause(): void;
  resume(): void;
  /** Restart the current level at its entry state (the pause menu's Restart level). */
  restartLevel(): void;
  /** Music and effects volumes and mute (#93), applied to sounds playing now and later. */
  setAudio(mix: AudioMix): void;
  /** Start sound after a tap or key press (#94): browsers keep audio suspended until one. */
  unlockAudio(): void;
  /** The session's audio context: 'none' without Web Audio (#94, for tests). */
  audioState(): AudioState;
  /** The renderer Phaser chose: 'webgl' or 'canvas' (#94); null before it boots. */
  renderer(): 'webgl' | 'canvas' | null;
  /** Idempotent; nothing of the session runs or is reachable afterwards. */
  destroy(): void;
  /** Diagnostics for the disposal test. */
  stats(): { pendingTimers: number; booted: boolean };
  /** A read-only look at the running game (tests, checkpoints); null before the level runs. */
  probe(): LegacyProbe | null;
}

/** Where the hero is, read from the running Game state. */
export interface LegacyProbe {
  readonly state: string;
  readonly level: number;
  readonly room: number;
  readonly blockX: number;
  readonly blockY: number;
  readonly charX: number;
  readonly face: number;
  readonly action: string;
  readonly alive: boolean;
  readonly health: number;
  readonly maxHealth: number;
}

interface KidLike {
  room: number;
  charBlockX: number;
  charBlockY: number;
  charX: number;
  charFace: number;
  action: string;
  alive: boolean;
  health: number;
  maxHealth: number;
}

interface PhaserGame extends BridgeGame {
  isBooted: boolean;
  paused: boolean;
  canvas: HTMLCanvasElement | null;
  stage: { disableVisibilityChange: boolean } | null;
  input: { keyboard: { stop(): void } | null } | null;
  state: { add(key: string, state: unknown): void; start(key: string): void; current: string; states: Record<string, { kid?: KidLike }> };
  destroy(): void;
}

export async function mountLegacySession(options: MountOptions): Promise<LegacySession> {
  const libraries = options.libraries ?? (await loadLegacyLibraries());
  const { Phaser, factory } = libraries;
  const scheduler: PausableScheduler = createScheduler();
  const clock = createActiveClock(options.elapsedMs ?? 0, options.config.clockStarted);
  let destroyed = false;
  let emitting = 0; // engine events being delivered (destroy() may be called from one)
  let paused = false;
  let game: PhaserGame | null = null;

  const control = createHost({
    scheduler,
    clock,
    input: options.input,
    config: options.config,
    timed: options.timed,
    timeLimitMs: options.timeLimitMs,
    canvas: () => game?.canvas ?? (options.container.querySelector('canvas') as HTMLCanvasElement),
    container: options.container,
    classicGestures: options.classicGestures,
    onEvent: (event) => {
      if (destroyed) return;
      emitting += 1;
      try {
        options.onEvent(event);
      } finally {
        emitting -= 1;
      }
    },
  });

  function teardown(g: PhaserGame): void {
    if (!g.isBooted) {
      // Phaser boots on a later tick; marking it booted makes that boot a no-op.
      g.isBooted = true;
      releaseGameReferences(g);
      return;
    }
    g.destroy();
    g.canvas?.remove();
    (g as { cache?: unknown }).cache = INERT_CACHE;
    releaseGameReferences(g);
  }

  const prince = factory.create(Phaser, control.host);
  // Reduced flashing (#93): the upstream draws every full-screen flash (damage, potions,
  // the shadow merge) through Utils.flashPattern; with the option on it draws none.
  const utils = prince.Utils as Record<string, unknown>;
  const upstreamFlash = utils.flashPattern;
  if (typeof upstreamFlash === 'function') {
    utils.flashPattern = function flashPattern(this: unknown, ...args: unknown[]) {
      return options.reducedFlashing?.() ? Promise.resolve() : (upstreamFlash as (...a: unknown[]) => unknown).apply(this, args);
    };
  }
  let mix: AudioMix = options.audio ?? DEFAULT_MIX;
  let mixer: SoundMixer | null = null;
  const boot = prince.Boot.prototype as { preload: (this: { game: PhaserGame }) => void; create: (this: { game: PhaserGame }) => void };
  const upstreamPreload = boot.preload;
  const upstreamCreate = boot.create;
  boot.preload = function preload() {
    const g = this.game;
    if (g.stage) g.stage.disableVisibilityChange = true;
    bridgeLoader(g, options.pack, (path) => control.host.emit('assetMissing', { path }));
    // Which sound keys are music, from the path the upstream loads them by.
    const musicKeys = new Set<string>();
    const bridgedAudio = g.load.audio as (key: string, urls: unknown) => unknown;
    g.load.audio = (key: string, urls: unknown) => {
      if (isMusicPath(String(Array.isArray(urls) ? urls[0] : urls))) musicKeys.add(key);
      return bridgedAudio(key, urls);
    };
    const manager = (g as unknown as { sound: SoundManagerLike | null }).sound;
    if (manager && typeof manager.add === 'function') mixer = mixSounds(manager, (key) => musicKeys.has(key), mix, options.onSound);
    upstreamPreload.call(this);
  };
  boot.create = function create() {
    // Ludexa's input layer reads the keyboard; Phaser's own window listeners stay off.
    this.game.input?.keyboard?.stop();
    // A lost WebGL picture (#94): pause at once and let the view recover from its checkpoint.
    const canvas = this.game.canvas;
    canvas?.addEventListener(
      'webglcontextlost',
      () => {
        if (destroyed) return;
        session.pause();
        options.onGraphicsLost?.();
      },
      { once: true },
    );
    upstreamCreate.call(this);
  };

  const renderer = options.renderer === 'canvas' ? Phaser.CANVAS : Phaser.AUTO;
  game = new Phaser.Game(640, 400, renderer, options.container, null, false, false) as PhaserGame;
  for (const key of LEGACY_STATES) game.state.add(key, prince[key]);
  game.state.start('Boot');

  const soundContext = () => (game as unknown as { sound?: { context?: { state?: string; resume?: () => Promise<void> } | null } } | null)?.sound?.context ?? null;
  const session: LegacySession = {
    clock,
    get paused() {
      return paused;
    },
    get destroyed() {
      return destroyed;
    },
    pause() {
      if (destroyed || paused) return;
      paused = true;
      scheduler.pause();
      if (game?.isBooted) game.paused = true;
    },
    resume() {
      if (destroyed || !paused) return;
      paused = false;
      scheduler.resume();
      if (game?.isBooted) game.paused = false;
    },
    restartLevel() {
      if (!destroyed) control.command('restartLevel');
    },
    setAudio(next) {
      if (destroyed) return;
      mix = next;
      mixer?.apply(next);
    },
    unlockAudio() {
      const context = soundContext();
      if (!destroyed && context?.state === 'suspended') void context.resume?.()?.catch(() => undefined);
    },
    audioState() {
      const state = soundContext()?.state;
      return state === 'suspended' || state === 'running' || state === 'closed' ? state : 'none';
    },
    renderer() {
      if (!game?.isBooted) return null;
      return (game as unknown as { renderType?: number }).renderType === Phaser.WEBGL ? 'webgl' : 'canvas';
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      scheduler.destroy();
      const g = game;
      game = null;
      if (!g) return;
      // Called from inside an engine event (the host ends the session on campaignCompleted):
      // the engine's own call goes on after the event returns (it resets its state and sound),
      // so Phaser is torn down once that call has returned, not under it.
      if (emitting > 0) {
        queueMicrotask(() => teardown(g));
        return;
      }
      teardown(g);
    },

    stats() {
      return { pendingTimers: scheduler.pending(), booted: Boolean(game?.isBooted) };
    },
    probe() {
      if (!game?.isBooted) return null;
      const current = game.state.current;
      const kid = game.state.states[current]?.kid;
      if (current !== 'Game' || !kid) return null;
      return {
        state: current,
        level: Number(prince.currentLevel),
        room: kid.room,
        blockX: kid.charBlockX,
        blockY: kid.charBlockY,
        charX: kid.charX,
        face: kid.charFace,
        action: kid.action,
        alive: kid.alive,
        health: kid.health,
        maxHealth: kid.maxHealth,
      };
    },
  };
  return session;
}
