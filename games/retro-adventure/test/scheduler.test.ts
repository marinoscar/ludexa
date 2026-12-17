import { describe, expect, it, vi } from 'vitest';
import { createScheduler, type TimerApi } from '../src/runtime/scheduler';

function fakeTimers() {
  let now = 0;
  const queue = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  const api: TimerApi = {
    setTimeout: (fn, ms) => {
      const id = next++;
      queue.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (handle) => queue.delete(handle as number),
    now: () => now,
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...queue].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at <= now) {
        queue.delete(id);
        t.fn();
      }
    }
  };
  return { api, advance, scheduled: () => queue.size };
}

describe('pausable scheduler', () => {
  it('fires a timer after its delay', () => {
    const t = fakeTimers();
    const s = createScheduler(t.api);
    const fn = vi.fn();
    s.setTimeout(fn, 100);
    t.advance(99);
    expect(fn).not.toHaveBeenCalled();
    t.advance(1);
    expect(fn).toHaveBeenCalledOnce();
    expect(s.pending()).toBe(0);
  });

  it('keeps the time left while paused and resumes with it', () => {
    const t = fakeTimers();
    const s = createScheduler(t.api);
    const fn = vi.fn();
    s.setTimeout(fn, 100);
    t.advance(60);
    s.pause();
    t.advance(10_000);
    expect(fn).not.toHaveBeenCalled();
    s.resume();
    t.advance(39);
    expect(fn).not.toHaveBeenCalled();
    t.advance(1);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('holds timers set while paused until resume', () => {
    const t = fakeTimers();
    const s = createScheduler(t.api);
    s.pause();
    const fn = vi.fn();
    s.setTimeout(fn, 10);
    t.advance(100);
    expect(fn).not.toHaveBeenCalled();
    s.resume();
    t.advance(10);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('clears one timer', () => {
    const t = fakeTimers();
    const s = createScheduler(t.api);
    const fn = vi.fn();
    const id = s.setTimeout(fn, 10);
    s.clearTimeout(id);
    t.advance(100);
    expect(fn).not.toHaveBeenCalled();
    expect(t.scheduled()).toBe(0);
  });

  it('fires nothing after destroy, including timers set afterwards', () => {
    const t = fakeTimers();
    const s = createScheduler(t.api);
    const fn = vi.fn();
    s.setTimeout(fn, 10);
    s.destroy();
    s.setTimeout(fn, 10);
    s.resume();
    t.advance(1000);
    expect(fn).not.toHaveBeenCalled();
    expect(s.pending()).toBe(0);
    expect(t.scheduled()).toBe(0);
  });
});
