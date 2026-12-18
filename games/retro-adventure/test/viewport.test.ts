// #94: the picture's fit, full screen and the wake lock.
import { describe, expect, it, vi } from 'vitest';
import { createWakeLock, enterFullscreen } from '../src/view/screen';
import { fitStage, INTEGER_KEEP } from '../src/view/viewport';

describe('fitStage (#94)', () => {
  it('keeps 8:5 and never exceeds the box', () => {
    for (const [w, h, dpr] of [
      [360, 600, 3],
      [844, 254, 3],
      [1280, 664, 1],
      [673, 841, 2.625],
      [1, 1, 1],
    ] as const) {
      const fit = fitStage(w, h, dpr);
      expect(fit.width).toBeLessThanOrEqual(w);
      expect(fit.height).toBeLessThanOrEqual(h);
      expect(Math.abs(fit.width * 5 - fit.height * 8)).toBeLessThanOrEqual(8);
    }
  });

  it('uses a whole-number scale when it keeps most of the picture', () => {
    // 1280 × 664 at 1×: largest fit is 3.32; 3 keeps 90%.
    expect(fitStage(1280, 664, 1)).toEqual({ width: 960, height: 600, scale: 3, integer: true });
    // 2×: largest 6.64 → 6 (90%): 960 CSS pixels.
    expect(fitStage(1280, 664, 2)).toMatchObject({ width: 960, scale: 6, integer: true });
  });

  it('falls back to the largest crisp fit when a whole number would waste too much', () => {
    // 600 × 1000 at 1×: largest 1.875; 1 keeps only 53%.
    const fit = fitStage(600, 1000, 1);
    expect(fit.integer).toBe(false);
    expect(fit.scale).toBeCloseTo(1.875);
    expect(fit.width).toBe(600);
    expect(1 / 1.875).toBeLessThan(INTEGER_KEEP);
  });

  it('an empty or broken box fits nothing, and a bad device ratio counts as 1', () => {
    expect(fitStage(0, 500)).toEqual({ width: 0, height: 0, scale: 0, integer: false });
    expect(fitStage(Number.NaN, 500)).toMatchObject({ width: 0 });
    expect(fitStage(640, 400, 0)).toEqual(fitStage(640, 400, 1));
  });
});

describe('full screen and the wake lock (#94)', () => {
  it('full screen reports a refusal instead of throwing', async () => {
    expect(await enterFullscreen(null)).toBe(false);
    expect(await enterFullscreen({} as Element)).toBe(false);
    const refused = { requestFullscreen: () => Promise.reject(new Error('not allowed')) } as unknown as Element;
    expect(await enterFullscreen(refused)).toBe(false);
    const ok = { requestFullscreen: vi.fn(() => Promise.resolve()) } as unknown as Element;
    expect(await enterFullscreen(ok)).toBe(true);
  });

  it('holds the screen awake only while playing, and asks again after the browser released it', async () => {
    const sentinels: Array<{ released: boolean; release: () => Promise<void>; fire?: () => void; addEventListener: (t: string, l: () => void) => void }> = [];
    const api = {
      request: vi.fn(async () => {
        const s = {
          released: false,
          fire: undefined as undefined | (() => void),
          release: vi.fn(async () => {
            s.released = true;
          }),
          addEventListener: (_t: string, l: () => void) => {
            s.fire = l;
          },
        };
        sentinels.push(s);
        return s;
      }),
    };
    const lock = createWakeLock(api);
    lock.set(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(lock.held).toBe(true);
    lock.set(false);
    expect(lock.held).toBe(false);
    expect(sentinels[0]!.released).toBe(true);
    lock.set(true);
    await Promise.resolve();
    await Promise.resolve();
    // The page was hidden: the browser released it; playing again asks again.
    sentinels[1]!.fire?.();
    expect(lock.held).toBe(false);
    lock.set(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(api.request).toHaveBeenCalledTimes(3);
    lock.dispose();
    expect(sentinels[2]!.released).toBe(true);
  });

  it('without the API, or when it refuses, nothing breaks', async () => {
    const none = createWakeLock(undefined);
    none.set(true);
    expect(none.held).toBe(false);
    const refusing = createWakeLock({ request: () => Promise.reject(new Error('NotAllowedError')) });
    refusing.set(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(refusing.held).toBe(false);
  });
});
