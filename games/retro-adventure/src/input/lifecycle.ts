/**
 * Clears the input core whenever play could lose track of what is held
 * (#85): the window loses focus, the page is hidden or hidden away, or the
 * device turns. Nothing pressed before comes back afterwards. `onLost` lets
 * the view pause the game at the same moment (#86: a window blur pauses).
 */
import type { ClearReason, InputCore } from './core';

type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export function clearInputOnLifecycle(
  win: Target,
  doc: Target & { readonly visibilityState?: string },
  core: InputCore,
  onLost?: (reason: Extract<ClearReason, 'blur' | 'pagehide' | 'orientation'>) => void,
): () => void {
  const lost = (reason: Extract<ClearReason, 'blur' | 'pagehide' | 'orientation'>) => {
    core.clear(reason);
    onLost?.(reason);
  };
  const blur = () => lost('blur');
  const pagehide = () => lost('pagehide');
  const orientation = () => core.clear('orientation');
  const visibility = () => {
    if (doc.visibilityState === 'hidden') lost('pagehide');
  };
  win.addEventListener('blur', blur);
  win.addEventListener('pagehide', pagehide);
  win.addEventListener('orientationchange', orientation);
  doc.addEventListener('visibilitychange', visibility);
  return () => {
    win.removeEventListener('blur', blur);
    win.removeEventListener('pagehide', pagehide);
    win.removeEventListener('orientationchange', orientation);
    doc.removeEventListener('visibilitychange', visibility);
  };
}
