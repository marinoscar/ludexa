/**
 * Pure formatters for the top bar (#22). No locale, no clock: the same input gives the
 * same text on every device.
 */
import type { ScoringMode } from './engine/types';

const MINUS = '\u2212';

/**
 * The score as shown (section 3): Standard a plain integer ("35"); Vegas signed points,
 * never money ("−52 points", "+208 points", "0 points"); None, or a null score, "".
 */
export function formatScore(mode: ScoringMode, score: number | null): string {
  if (mode === 'none' || score === null) return '';
  const n = Math.trunc(score);
  if (mode === 'vegas') {
    const sign = n > 0 ? '+' : n < 0 ? MINUS : '';
    return `${sign}${Math.abs(n)} points`;
  }
  return n < 0 ? `${MINUS}${-n}` : String(n);
}

/** Active time as `m:ss`, or `h:mm:ss` from one hour; whole seconds, rounded down. */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
