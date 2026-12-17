/**
 * The Ludexa host the patched legacy runtime calls (`PrinceJS.host`, patches
 * 0001–0004): timers, the active campaign clock, the instance's own DOM,
 * normalised input, typed events and the session's start configuration.
 */
import type { PausableScheduler } from './scheduler';

/** The five held gameplay signals and the edge-triggered actions (spec §5.1). */
export type HeldAction = 'left' | 'right' | 'up' | 'down' | 'action';
export type EdgeAction = 'info' | 'continue' | 'pause';
export type AdventureAction = HeldAction | EdgeAction;

/** Where a session enters the legacy states. */
export type EntryState = 'Title' | 'Cutscene' | 'Game';

/** How the legacy runtime starts (read by the patched `applyQuery`). */
export interface LegacyConfig {
  readonly level: number;
  readonly maxHealth: number;
  /** Health to enter the level with, or null for full health. */
  readonly health: number | null;
  /** Guard strength, 0–100 (100 is the original). */
  readonly strength: number;
  /** The campaign clock was already running (a resumed campaign). */
  readonly clockStarted: boolean;
  readonly autoStart: boolean;
  readonly entryState: EntryState;
}

/** What the runtime reports (spec §4.4). */
export type LegacyEvent =
  | { type: 'levelStarted'; level: number; health: number; maxHealth: number }
  | { type: 'levelCompleted'; level: number; nextLevel: number; health: number; maxHealth: number; skipped: boolean }
  | { type: 'died'; level: number }
  | { type: 'timerExpired'; level: number }
  | { type: 'campaignCompleted'; level: number }
  | { type: 'campaignEnded'; reason: 'completed' | 'timerExpired' }
  | { type: 'skipTimePenalty' }
  | { type: 'timerReset' }
  | { type: 'progress'; level: number; maxHealth: number; strength: number }
  | { type: 'assetMissing'; path: string };

export interface InputReader {
  /** Whether a held action is down now. */
  held(action: HeldAction): boolean;
  /** Takes an edge (true once per press). */
  consume(action: EdgeAction): boolean;
  /**
   * Called once at the start of every simulation tick, before the hero reads
   * `held` (the input core's frame boundary, #85). Optional.
   */
  beginTick?(): void;
}

/** The object the vendored code reads as `PrinceJS.host`. */
export interface LegacyHost {
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  canvas(): HTMLCanvasElement;
  container(): HTMLElement;
  random(): number;
  elapsedMs(): number;
  startClock(): void;
  stopClock(): void;
  tick(ms: number): void;
  timed(): boolean;
  config(): LegacyConfig;
  progress(state: { level: number; maxHealth: number; strength: number }): void;
  emit(type: string, payload: Record<string, unknown>): void;
  held(action: string): boolean;
  consume(action: string): boolean;
  takeCommand(): string | null;
  classicGestures(): boolean;
}

/** The campaign's active clock: advances only with the simulation (spec §7.2). */
export interface ActiveClock {
  elapsedMs(): number;
  readonly running: boolean;
  readonly started: boolean;
  start(): void;
  stop(): void;
  tick(ms: number): void;
}

export function createActiveClock(initialMs = 0, started = false): ActiveClock {
  let elapsed = Math.max(0, Number.isFinite(initialMs) ? initialMs : 0);
  let isStarted = started;
  let stopped = false;
  return {
    elapsedMs: () => elapsed,
    get running() {
      return isStarted && !stopped;
    },
    get started() {
      return isStarted;
    },
    start() {
      isStarted = true;
    },
    stop() {
      stopped = true;
    },
    tick(ms) {
      if (isStarted && !stopped && Number.isFinite(ms) && ms > 0) elapsed += ms;
    },
  };
}

const HELD = new Set<string>(['left', 'right', 'up', 'down', 'action']);
const EDGES = new Set<string>(['info', 'continue', 'pause']);

export interface HostOptions {
  readonly scheduler: PausableScheduler;
  readonly clock: ActiveClock;
  readonly input: InputReader;
  readonly config: LegacyConfig;
  /** Classic mode counts down; relaxed and practice do not. */
  readonly timed: boolean;
  readonly canvas: () => HTMLCanvasElement;
  readonly container: HTMLElement;
  readonly onEvent: (event: LegacyEvent) => void;
  readonly random?: () => number;
  readonly classicGestures?: () => boolean;
}

export interface HostControl {
  readonly host: LegacyHost;
  /** Queues a command the Game state takes on its next update (`restartLevel`). */
  command(name: 'restartLevel'): void;
}

const EVENT_TYPES = new Set([
  'levelStarted',
  'levelCompleted',
  'died',
  'timerExpired',
  'campaignCompleted',
  'campaignEnded',
  'skipTimePenalty',
  'timerReset',
  'assetMissing',
]);

export function createHost(options: HostOptions): HostControl {
  let pendingCommand: string | null = null;
  const host: LegacyHost = {
    setTimeout: (fn, ms) => options.scheduler.setTimeout(fn, ms),
    clearTimeout: (id) => options.scheduler.clearTimeout(id),
    canvas: options.canvas,
    container: () => options.container,
    random: options.random ?? Math.random,
    elapsedMs: () => options.clock.elapsedMs(),
    startClock: () => options.clock.start(),
    stopClock: () => options.clock.stop(),
    tick: (ms) => {
      options.input.beginTick?.();
      options.clock.tick(ms);
    },
    timed: () => options.timed,
    config: () => options.config,
    progress: (state) => options.onEvent({ type: 'progress', ...state }),
    emit: (type, payload) => {
      if (EVENT_TYPES.has(type)) options.onEvent({ type, ...payload } as LegacyEvent);
    },
    held: (action) => HELD.has(action) && options.input.held(action as HeldAction),
    consume: (action) => EDGES.has(action) && options.input.consume(action as EdgeAction),
    takeCommand: () => {
      const command = pendingCommand;
      pendingCommand = null;
      return command;
    },
    classicGestures: options.classicGestures ?? (() => false),
  };
  return {
    host,
    command: (name) => {
      pendingCommand = name;
    },
  };
}
