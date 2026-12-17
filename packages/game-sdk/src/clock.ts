/** A monotonic millisecond clock. Inject a fake one in tests. */
export interface Clock {
  now(): number;
}

/** `performance.now()` when available (monotonic), else `Date.now()`. */
export const systemClock: Clock = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
};

/** Wall-clock time in epoch milliseconds, for timestamps on saves and results. */
export interface WallClock {
  nowEpochMs(): number;
}

export const systemWallClock: WallClock = { nowEpochMs: () => Date.now() };

/**
 * Active play time. It counts only while it is started, not paused and in the
 * foreground; time spent backgrounded or paused never counts, however long.
 */
export class ActiveClock {
  private accumulated: number;
  private runningSince: number | null = null;
  private started = false;
  private paused = false;
  private foreground = true;

  constructor(
    private readonly clock: Clock,
    initialMs = 0,
  ) {
    this.accumulated = initialMs;
  }

  /** Begin counting (the first action). Idempotent. */
  start(): void {
    this.started = true;
    this.update();
  }

  /** Stop counting for good (game over). */
  stop(): void {
    this.settle();
    this.started = false;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.update();
  }

  setForeground(foreground: boolean): void {
    this.foreground = foreground;
    this.update();
  }

  isRunning(): boolean {
    return this.runningSince !== null;
  }

  isStarted(): boolean {
    return this.started;
  }

  /** Active milliseconds so far, rounded down. */
  elapsedMs(): number {
    const live = this.runningSince === null ? 0 : this.clock.now() - this.runningSince;
    return Math.floor(this.accumulated + Math.max(0, live));
  }

  private settle(): void {
    if (this.runningSince !== null) {
      this.accumulated += Math.max(0, this.clock.now() - this.runningSince);
      this.runningSince = null;
    }
  }

  private update(): void {
    const shouldRun = this.started && !this.paused && this.foreground;
    if (shouldRun && this.runningSince === null) this.runningSince = this.clock.now();
    if (!shouldRun) this.settle();
  }
}
