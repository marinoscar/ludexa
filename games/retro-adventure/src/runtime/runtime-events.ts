/**
 * The adapter's events (#83). Every event carries the session it came from and
 * the generation (one per `start`) that produced it; the adapter drops any
 * event of an older generation or a destroyed session, so a level that ends
 * after the player left, or restarted, changes nothing.
 */
export interface RuntimeCheckpoint {
  /** Level to enter (1-based). */
  readonly level: number;
  /** Health to enter with; null is full health. */
  readonly health: number | null;
  readonly maxHealth: number;
  /** Campaign milliseconds played before this point. */
  readonly elapsedMs: number;
  /** The campaign clock had started (Classic). */
  readonly clockStarted: boolean;
}

export type RuntimeEventPayload =
  | { readonly type: 'ready' }
  | { readonly type: 'checkpoint'; readonly checkpoint: RuntimeCheckpoint }
  | { readonly type: 'levelStarted'; readonly level: number; readonly health: number; readonly maxHealth: number }
  | { readonly type: 'levelCompleted'; readonly level: number; readonly nextLevel: number; readonly health: number; readonly maxHealth: number; readonly skipped: boolean }
  | { readonly type: 'died'; readonly level: number }
  | { readonly type: 'campaignCompleted'; readonly level: number }
  | { readonly type: 'timerExpired'; readonly level: number }
  /** The WebGL picture was lost (#94): the view restarts from the campaign's checkpoint on canvas. */
  | { readonly type: 'graphicsLost' }
  /** A sound effect started (#95): the view may show it as a text cue. Never music. */
  | { readonly type: 'sound'; readonly key: string }
  | { readonly type: 'recoverableError'; readonly code: 'asset_missing'; readonly detail: string }
  | { readonly type: 'fatalError'; readonly code: 'pack_failed' | 'mount_failed'; readonly detail: string };

export type RuntimeEvent = RuntimeEventPayload & { readonly sessionId: string; readonly generation: number };

export type RuntimeListener = (event: RuntimeEvent) => void;
