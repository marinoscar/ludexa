/**
 * The legacy runtime's timers (patch 0001). Upstream schedules game logic with
 * `setTimeout`: wall time that keeps running while the game is paused, in the
 * background or already closed. This scheduler pauses with the game, resumes
 * with the time each timer had left, and clears everything on `destroy()`, so
 * nothing fires after exit (spec §4.4, INT-02).
 */

export interface TimerApi {
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  readonly now: () => number;
}

export interface PausableScheduler {
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  pause(): void;
  resume(): void;
  destroy(): void;
  /** Timers waiting to fire (for tests and the disposal check). */
  pending(): number;
  readonly paused: boolean;
}

interface Timer {
  readonly fn: () => void;
  remaining: number;
  startedAt: number;
  handle: unknown;
}

const defaultTimers = (): TimerApi => ({
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  now: () => globalThis.performance.now(),
});

export function createScheduler(timers: TimerApi = defaultTimers()): PausableScheduler {
  const active = new Map<number, Timer>();
  let nextId = 1;
  let paused = false;
  let destroyed = false;

  const arm = (id: number, timer: Timer) => {
    timer.startedAt = timers.now();
    timer.handle = timers.setTimeout(() => {
      active.delete(id);
      timer.fn();
    }, Math.max(0, timer.remaining));
  };

  return {
    setTimeout(fn, ms) {
      const id = nextId++;
      if (destroyed) return id;
      const timer: Timer = { fn, remaining: Number.isFinite(ms) ? Math.max(0, ms) : 0, startedAt: 0, handle: null };
      active.set(id, timer);
      if (!paused) arm(id, timer);
      return id;
    },
    clearTimeout(id) {
      const timer = active.get(id);
      if (!timer) return;
      if (timer.handle !== null) timers.clearTimeout(timer.handle);
      active.delete(id);
    },
    pause() {
      if (paused || destroyed) return;
      paused = true;
      const now = timers.now();
      for (const timer of active.values()) {
        if (timer.handle === null) continue;
        timers.clearTimeout(timer.handle);
        timer.handle = null;
        timer.remaining = Math.max(0, timer.remaining - (now - timer.startedAt));
      }
    },
    resume() {
      if (!paused || destroyed) return;
      paused = false;
      for (const [id, timer] of active) arm(id, timer);
    },
    destroy() {
      destroyed = true;
      for (const timer of active.values()) if (timer.handle !== null) timers.clearTimeout(timer.handle);
      active.clear();
    },
    pending: () => active.size,
    get paused() {
      return paused;
    },
  };
}
