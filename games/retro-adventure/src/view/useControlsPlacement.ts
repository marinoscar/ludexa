/**
 * `reservedPx`: the page's own bars and what sits under the picture (the Time and Pause
 * row sits in a control column or the control row, never in a row of its own).
 *
 * Where the touch controls go on this screen (#188): beside or below the picture,
 * whichever leaves it larger. Measured on every resize, rotation, fold or unfold;
 * only the layout changes, the running game is never restarted by it.
 */
import { useEffect, useState } from 'react';
import { controlsPlacement, type ControlsPlacement } from './viewport';

/** The Time and Pause row's height with its gap (part of `STAGE_RESERVED_PX`; beside or below the picture it takes no row of its own). */
export const TOP_ROW_PX = 56;

export function useControlsPlacement(enabled: boolean, metrics: { readonly columnWidth: number; readonly rowHeight: number }, reservedPx: number): ControlsPlacement {
  const { columnWidth, rowHeight } = metrics;
  const [placement, setPlacement] = useState<ControlsPlacement>('beside');
  useEffect(() => {
    if (!enabled) {
      setPlacement('beside');
      return;
    }
    const measure = () => {
      const vv = window.visualViewport;
      const width = (vv?.width ?? window.innerWidth) - 16;
      const height = (vv?.height ?? window.innerHeight) - reservedPx;
      setPlacement(controlsPlacement({ width, height, columnWidth, rowHeight, dpr: window.devicePixelRatio || 1 }));
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    window.visualViewport?.addEventListener('resize', measure);
    document.addEventListener('fullscreenchange', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', measure);
    };
  }, [enabled, columnWidth, rowHeight, reservedPx]);
  return placement;
}
