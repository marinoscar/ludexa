/**
 * Measures the stage's box and the screen's free height, and fits the picture
 * (#94): on every resize, rotation, fold or unfold (ResizeObserver, the visual
 * viewport) and on entering or leaving full screen. Only the picture's size
 * changes; the running game is never restarted by it.
 */
import { useEffect, useState, type RefObject } from 'react';
import { fitStage, type StageFit } from './viewport';

export function useStageFit(box: RefObject<HTMLElement | null>, reservedPx: number): StageFit | null {
  const [fit, setFit] = useState<StageFit | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const vv = window.visualViewport;
        const height = (vv?.height ?? window.innerHeight) - reservedPx;
        const next = fitStage(el.clientWidth, height, window.devicePixelRatio || 1);
        setFit((current) => (current && current.width === next.width && current.scale === next.scale ? current : next));
      });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    window.visualViewport?.addEventListener('resize', measure);
    document.addEventListener('fullscreenchange', measure);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', measure);
    };
  }, [box, reservedPx]);
  return fit;
}
