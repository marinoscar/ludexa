/**
 * Full screen and the screen wake lock (#94). Both are best effort: a refusal
 * (no API, no user gesture, an Android web view without full-screen support)
 * is reported to the caller and never stops the game.
 */

/** Ask for full screen on `el` (call from a tap or a key press). Resolves whether it worked. */
export async function enterFullscreen(el: Element | null): Promise<boolean> {
  try {
    if (!el || typeof (el as HTMLElement).requestFullscreen !== 'function') return false;
    await (el as HTMLElement).requestFullscreen({ navigationUI: 'hide' });
    return true;
  } catch {
    return false;
  }
}

export async function exitFullscreen(doc: Document = document): Promise<void> {
  try {
    if (doc.fullscreenElement) await doc.exitFullscreen();
  } catch {
    // Already left, or not allowed: nothing to do.
  }
}

interface SentinelLike {
  released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
}
interface WakeLockApi {
  request(type: 'screen'): Promise<SentinelLike>;
}

export interface WakeLock {
  /** Hold the screen awake while `on`; released otherwise. */
  set(on: boolean): void;
  readonly held: boolean;
  dispose(): void;
}

/** Keeps the screen awake only while asked to (actively playing). */
export function createWakeLock(api: WakeLockApi | undefined = (globalThis.navigator as { wakeLock?: WakeLockApi } | undefined)?.wakeLock): WakeLock {
  let wanted = false;
  let sentinel: SentinelLike | null = null;
  let asking = false;
  let disposed = false;
  const release = () => {
    const s = sentinel;
    sentinel = null;
    if (s && !s.released) void s.release().catch(() => undefined);
  };
  const sync = () => {
    if (disposed || !api) return;
    if (!wanted) {
      release();
      return;
    }
    if (sentinel || asking) return;
    asking = true;
    api
      .request('screen')
      .then((s) => {
        asking = false;
        if (!wanted || disposed) {
          void s.release().catch(() => undefined);
          return;
        }
        sentinel = s;
        // The browser releases it when the page is hidden; a later `set(true)` asks again.
        s.addEventListener?.('release', () => {
          if (sentinel === s) sentinel = null;
        });
      })
      .catch(() => {
        asking = false;
      });
  };
  return {
    set(on) {
      wanted = on;
      sync();
    },
    get held() {
      return sentinel !== null;
    },
    dispose() {
      disposed = true;
      wanted = false;
      release();
    },
  };
}
