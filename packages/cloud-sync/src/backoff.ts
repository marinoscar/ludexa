/**
 * Retry delays: capped exponential backoff with full jitter.
 *
 *   delay(attempt) = random() * min(capMs, baseMs * 2^(attempt - 1))
 *
 * With the defaults (base 2 s, cap 15 min) the ceiling is 2 s, 4 s, 8 s, …,
 * 512 s, then 15 min from the 10th attempt on. Full jitter spreads the retries
 * of many devices after an outage. `attempt` counts from 1.
 */
export interface BackoffOptions {
  readonly baseMs?: number;
  readonly capMs?: number;
}

export const DEFAULT_BACKOFF_BASE_MS = 2_000;
export const DEFAULT_BACKOFF_CAP_MS = 15 * 60_000;

/** The upper bound of the delay before attempt `attempt` (no jitter). */
export function backoffCeilingMs(attempt: number, options: BackoffOptions = {}): number {
  const base = options.baseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const cap = options.capMs ?? DEFAULT_BACKOFF_CAP_MS;
  const exponent = Math.min(Math.max(1, Math.floor(attempt)) - 1, 30);
  return Math.min(cap, base * 2 ** exponent);
}

/** A jittered delay in `[0, backoffCeilingMs(attempt)]`; `random` returns a number in `[0, 1)`. */
export function backoffDelayMs(attempt: number, random: () => number = Math.random, options: BackoffOptions = {}): number {
  const r = Math.min(Math.max(random(), 0), 1);
  return Math.floor(r * backoffCeilingMs(attempt, options));
}
