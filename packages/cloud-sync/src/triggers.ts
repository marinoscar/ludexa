import type { SyncClient } from './client.js';

/** The parts of `window` and `document` the triggers use (both optional: no DOM, no automatic triggers). */
export interface TriggerTargets {
  readonly window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  readonly document?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}

export interface SyncTriggerOptions extends TriggerTargets {
  /** Wait this long after the last trigger before syncing. Default 1500 ms. */
  readonly debounceMs?: number;
  /** Sync once when attached (if visible). Default `true`. */
  readonly syncOnAttach?: boolean;
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
}

export interface SyncTriggers {
  /** An explicit request (Settings "Sync now"): debounced like the others. */
  trigger(): void;
  detach(): void;
}

/**
 * Syncs when the app comes to the foreground (`visibilitychange` to visible),
 * when the device reconnects (`online`), and on request. Debounced; no timer
 * runs while the page is hidden, and nothing polls.
 */
export function attachSyncTriggers(client: SyncClient, options: SyncTriggerOptions = {}): SyncTriggers {
  const win = options.window ?? (typeof window === 'undefined' ? undefined : window);
  const doc = options.document ?? (typeof document === 'undefined' ? undefined : document);
  const debounceMs = options.debounceMs ?? 1500;
  const set = options.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clear = options.clearTimeout ?? ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>));
  let timer: unknown;
  let detached = false;

  const hidden = () => doc?.visibilityState === 'hidden';
  const cancel = () => {
    if (timer !== undefined) clear(timer);
    timer = undefined;
  };
  const schedule = () => {
    if (detached || hidden()) return;
    cancel();
    timer = set(() => {
      timer = undefined;
      if (!detached && !hidden()) void client.syncNow();
    }, debounceMs);
  };
  const onVisibility = () => (hidden() ? cancel() : schedule());
  const onOnline = () => schedule();

  doc?.addEventListener('visibilitychange', onVisibility);
  win?.addEventListener('online', onOnline);
  if (options.syncOnAttach ?? true) schedule();

  return {
    trigger: schedule,
    detach() {
      detached = true;
      cancel();
      doc?.removeEventListener('visibilitychange', onVisibility);
      win?.removeEventListener('online', onOnline);
    },
  };
}
