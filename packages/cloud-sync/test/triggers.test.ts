import { describe, expect, it, vi } from 'vitest';

import { attachSyncTriggers, type SyncClient } from '../src/index.js';

function setup(visibility: 'visible' | 'hidden' = 'visible') {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: visibility as DocumentVisibilityState });
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  const client = { syncNow: vi.fn(async () => ({ state: 'idle', pending: 0 })) } as unknown as SyncClient & { syncNow: ReturnType<typeof vi.fn> };
  const triggers = attachSyncTriggers(client, {
    window: win as unknown as Window,
    document: doc as unknown as Document,
    debounceMs: 100,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (handle) => {
      (handle as { cleared: boolean }).cleared = true;
    },
  });
  const fire = () => {
    for (const t of timers.splice(0)) if (!t.cleared) t.fn();
  };
  const live = () => timers.filter((t) => !t.cleared).length;
  return { win, doc, client, triggers, fire, live };
}

describe('attachSyncTriggers', () => {
  it('syncs on attach, on foreground, on reconnection and on request, debounced', () => {
    const { win, doc, client, triggers, fire, live } = setup();
    expect(live()).toBe(1);
    fire();
    expect(client.syncNow).toHaveBeenCalledTimes(1);

    win.dispatchEvent(new Event('online'));
    doc.dispatchEvent(new Event('visibilitychange'));
    triggers.trigger();
    expect(live()).toBe(1); // three triggers, one pending run
    fire();
    expect(client.syncNow).toHaveBeenCalledTimes(2);
  });

  it('runs no timer while hidden and cancels a pending one when the app goes to the background', () => {
    const { win, doc, client, triggers, fire, live } = setup('hidden');
    expect(live()).toBe(0);
    win.dispatchEvent(new Event('online'));
    triggers.trigger();
    expect(live()).toBe(0);

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(live()).toBe(1);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(live()).toBe(0);
    fire();
    expect(client.syncNow).not.toHaveBeenCalled();
  });

  it('stops listening when detached', () => {
    const { win, client, triggers, fire, live } = setup();
    triggers.detach();
    expect(live()).toBe(0);
    win.dispatchEvent(new Event('online'));
    triggers.trigger();
    fire();
    expect(client.syncNow).not.toHaveBeenCalled();
  });

  it('works without a DOM (explicit triggers only)', () => {
    const client = { syncNow: vi.fn(async () => ({ state: 'idle', pending: 0 })) } as unknown as SyncClient;
    vi.useFakeTimers();
    try {
      const triggers = attachSyncTriggers(client, { debounceMs: 10, syncOnAttach: false });
      triggers.trigger();
      vi.advanceTimersByTime(10);
      expect(client.syncNow).toHaveBeenCalledTimes(1);
      triggers.detach();
    } finally {
      vi.useRealTimers();
    }
  });
});
