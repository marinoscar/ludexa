/**
 * Mounts one legacy session in a container (ADR §4): a Phaser game of its own,
 * a PrinceJS namespace of its own, timers that pause with the game, assets
 * served from a prepared pack, and a `destroy()` that leaves nothing running.
 */
import { bridgeLoader, type BridgeGame } from './loader-bridge';
import { createHost, createActiveClock, type ActiveClock, type InputReader, type LegacyConfig, type LegacyEvent } from './host';
import { loadLegacyLibraries, type LegacyLibraries } from './legacy';
import type { PreparedPack } from './pack';
import { createScheduler, type PausableScheduler } from './scheduler';

/** The upstream's legacy states, in the order it registers them. */
export const LEGACY_STATES = ['Boot', 'Preloader', 'Game', 'Title', 'EndTitle', 'Credits', 'Cutscene'] as const;

export type Renderer = 'auto' | 'canvas';

export interface MountOptions {
  readonly container: HTMLElement;
  readonly pack: PreparedPack;
  readonly config: LegacyConfig;
  readonly input: InputReader;
  readonly timed: boolean;
  readonly onEvent: (event: LegacyEvent) => void;
  /** Campaign milliseconds already played (a resumed campaign). */
  readonly elapsedMs?: number;
  readonly renderer?: Renderer;
  readonly classicGestures?: () => boolean;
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
  /** Idempotent; nothing of the session runs or is reachable afterwards. */
  destroy(): void;
  /** Diagnostics for the disposal test. */
  stats(): { pendingTimers: number; booted: boolean };
}

interface PhaserGame extends BridgeGame {
  isBooted: boolean;
  paused: boolean;
  canvas: HTMLCanvasElement | null;
  stage: { disableVisibilityChange: boolean } | null;
  input: { keyboard: { stop(): void } | null } | null;
  state: { add(key: string, state: unknown): void; start(key: string): void };
  destroy(): void;
}

export async function mountLegacySession(options: MountOptions): Promise<LegacySession> {
  const libraries = options.libraries ?? (await loadLegacyLibraries());
  const { Phaser, factory } = libraries;
  const scheduler: PausableScheduler = createScheduler();
  const clock = createActiveClock(options.elapsedMs ?? 0, options.config.clockStarted);
  let destroyed = false;
  let paused = false;
  let game: PhaserGame | null = null;

  const control = createHost({
    scheduler,
    clock,
    input: options.input,
    config: options.config,
    timed: options.timed,
    canvas: () => game?.canvas ?? (options.container.querySelector('canvas') as HTMLCanvasElement),
    container: options.container,
    classicGestures: options.classicGestures,
    onEvent: (event) => {
      if (!destroyed) options.onEvent(event);
    },
  });

  const prince = factory.create(Phaser, control.host);
  const boot = prince.Boot.prototype as { preload: (this: { game: PhaserGame }) => void; create: (this: { game: PhaserGame }) => void };
  const upstreamPreload = boot.preload;
  const upstreamCreate = boot.create;
  boot.preload = function preload() {
    const g = this.game;
    if (g.stage) g.stage.disableVisibilityChange = true;
    bridgeLoader(g, options.pack, (path) => control.host.emit('assetMissing', { path }));
    upstreamPreload.call(this);
  };
  boot.create = function create() {
    // Ludexa's input layer reads the keyboard; Phaser's own window listeners stay off.
    this.game.input?.keyboard?.stop();
    upstreamCreate.call(this);
  };

  const renderer = options.renderer === 'canvas' ? Phaser.CANVAS : Phaser.AUTO;
  game = new Phaser.Game(640, 400, renderer, options.container, null, false, false) as PhaserGame;
  for (const key of LEGACY_STATES) game.state.add(key, prince[key]);
  game.state.start('Boot');

  return {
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
    destroy() {
      if (destroyed) return;
      destroyed = true;
      scheduler.destroy();
      const g = game;
      game = null;
      if (!g) return;
      if (!g.isBooted) {
        // Phaser boots on a later tick; marking it booted makes that boot a no-op.
        g.isBooted = true;
        return;
      }
      g.destroy();
      g.canvas?.remove();
    },
    stats() {
      return { pendingTimers: scheduler.pending(), booted: Boolean(game?.isBooted) };
    },
  };
}
