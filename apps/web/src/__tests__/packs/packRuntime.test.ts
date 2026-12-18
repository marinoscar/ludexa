// E04 (#164): when the pack sync runs, and that a failure only waits and retries.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api', () => ({ api: {} }));

import { PACK_REFRESH_MS, startPackSync, untilNoGameOpen } from '../../packs/runtime';
import { isAnyGameOpen, markGameOpen } from '../../packs/state';
import type { PackSyncDeps } from '../../packs/sync';

function deps(list: PackSyncDeps['list']): PackSyncDeps {
  return {
    games: [],
    list,
    download: async () => new Uint8Array(),
    sha256: async () => '',
    untilNoGameOpen: async () => undefined,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('pack sync runtime (#164)', () => {
  it('runs at start, retries after a failure with a pause, and runs when the device comes back online', async () => {
    vi.useFakeTimers();
    const list = vi.fn<PackSyncDeps['list']>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    const runtime = startPackSync({ deps: deps(list) });
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(list).toHaveBeenCalledTimes(2);
    // Succeeded: no more retries.
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(list).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(3);
    runtime.stop();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('runs again when the app comes to the front only after the refresh interval', async () => {
    vi.useFakeTimers();
    const list = vi.fn<PackSyncDeps['list']>().mockResolvedValue([]);
    const runtime = startPackSync({ deps: deps(list) });
    await vi.advanceTimersByTimeAsync(0);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PACK_REFRESH_MS);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(2);
    runtime.stop();
  });

  it('knows while the play page holds a game open, and waits until it is closed', async () => {
    expect(isAnyGameOpen()).toBe(false);
    const release = markGameOpen();
    expect(isAnyGameOpen()).toBe(true);
    release();
    release();
    expect(isAnyGameOpen()).toBe(false);
    vi.useFakeTimers();
    let open = true;
    let done = false;
    void untilNoGameOpen(() => open, 2000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(done).toBe(false);
    open = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).toBe(true);
  });
});
