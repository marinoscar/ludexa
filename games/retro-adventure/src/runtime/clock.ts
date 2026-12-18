/**
 * The campaign's active clock (#90, spec §7.2). It is not a wall clock: it
 * advances only when the legacy simulation runs a world step (`tick(80)`, the
 * source's 80 ms cadence), so pause, background, menus, loading, cutscenes,
 * a killed app and a changed device clock consume none of it.
 *
 * Catch-up is bounded by the engine: Phaser's timer runs the 80 ms loop at
 * most once per rendered frame and re-bases itself after a gap longer than a
 * second, so a long frame or a return from the background is never paid out
 * as one large delta. The clock refuses a step larger than one world step for
 * the same reason, and it never goes back.
 */
export const WORLD_STEP_MS = 80;

export interface ActiveClock {
  elapsedMs(): number;
  readonly running: boolean;
  readonly started: boolean;
  start(): void;
  stop(): void;
  tick(ms: number): void;
}

export function createActiveClock(initialMs = 0, started = false): ActiveClock {
  let elapsed = Math.max(0, Number.isFinite(initialMs) ? Math.floor(initialMs) : 0);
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
      if (isStarted && !stopped && Number.isFinite(ms) && ms > 0) elapsed += Math.min(ms, WORLD_STEP_MS);
    },
  };
}
