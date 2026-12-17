/**
 * Clears the input core whenever play could lose track of what is held
 * (#85): the window loses focus, the page is hidden or hidden away, or the
 * device turns. Nothing pressed before comes back afterwards.
 */
import type { InputCore } from './core';

type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export function clearInputOnLifecycle(win: Target, doc: Target & { readonly visibilityState?: string }, core: InputCore): () => void {
  const blur = () => core.clear('blur');
  const pagehide = () => core.clear('pagehide');
  const orientation = () => core.clear('orientation');
  const visibility = () => {
    if (doc.visibilityState === 'hidden') core.clear('pagehide');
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
