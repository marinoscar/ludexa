// #94: the picture's fit, full screen and the wake lock.
import { describe, expect, it, vi } from 'vitest';
import { createWakeLock, enterFullscreen } from '../src/view/screen';
import { controlsPlacement, fitStage, INTEGER_KEEP } from '../src/view/viewport';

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

describe('controlsPlacement (#188)', () => {
  // The default controls: a 184 px column beside, a 180 px row below; 136 px of page bars.
  const metrics = { columnWidth: 184, rowHeight: 180 };
  const at = (w: number, h: number, dpr = 1) => controlsPlacement({ width: w - 16, height: h - 80 - 44, ...metrics, topRowHeight: 56, dpr });

  it('puts the controls below on upright and near-square screens', () => {
    expect(at(360, 640, 3)).toBe('below');
    expect(at(390, 844, 3)).toBe('below');
    expect(at(768, 1024, 2)).toBe('below');
    // An unfolded foldable in the browser: about 690 × 600 CSS px.
    expect(at(690, 600, 2.6)).toBe('below');
    // A 4:3 tablet on its side: below still leaves the larger picture.
    expect(at(1024, 768, 2)).toBe('below');
  });

  it('puts them beside on wide screens', () => {
    expect(at(844, 390, 3)).toBe('beside');
    expect(at(1440, 900, 1)).toBe('beside');
    expect(at(3840, 2160, 1)).toBe('beside');
  });

  it('always picks the arrangement with the larger picture', () => {
    for (const [w, h] of [
      [360, 640],
      [690, 600],
      [900, 1000],
      [1024, 768],
      [1440, 900],
      [3840, 2160],
    ] as const) {
      const width = w - 16;
      const height = h - 124;
      const beside = fitStage(width - 2 * (metrics.columnWidth + 8), height - 56).width;
      const below = fitStage(width, height - metrics.rowHeight - 8).width;
      expect(controlsPlacement({ width, height, ...metrics, topRowHeight: 56 })).toBe(below > beside ? 'below' : 'beside');
    }
  });

  it('with no controls shown, the picture fills the area (beside, zero-width columns)', () => {
    expect(controlsPlacement({ width: 1904, height: 944, columnWidth: 0, rowHeight: 0 })).toBe('beside');
    expect(fitStage(3840 - 16, 2160 - 136, 1).width).toBeGreaterThan(3000);
  });
});

describe('controlsMetrics (#188)', () => {
  it('matches the default layout, and takes no space when the controls are hidden', async () => {
    const { controlsMetrics } = await import('../src/input/touch-controller');
    const { DEFAULT_TOUCH_LAYOUT } = await import('../src/input/touch-layout');
    expect(controlsMetrics(DEFAULT_TOUCH_LAYOUT, true)).toEqual({ columnWidth: 184, rowHeight: 180 });
    expect(controlsMetrics(DEFAULT_TOUCH_LAYOUT, false)).toEqual({ columnWidth: 0, rowHeight: 0 });
  });
});
