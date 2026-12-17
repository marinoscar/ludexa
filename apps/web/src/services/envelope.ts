/**
 * How a game save sits inside a local-storage session.
 *
 * `@ludexa/local-storage` keeps a session's `state` as one JSON value, but the
 * SDK's `StoredSave` carries three facts the session record has no field for:
 * the game version that wrote it, the active play time and when the game was
 * started. They travel next to the game's own state in a small envelope:
 *
 * ```json
 * { "envelope": 1, "game": <engine.serialize(state)>, "meta": { "gameVersion": "0.1.0", "activeMs": 4200, "startedAt": 1800000000000 } }
 * ```
 *
 * The session's own `saveSchemaVersion`, `mode`, `seed`, `revision` and
 * `status` stay in the session record. A state that is not an envelope (a save
 * written some other way) is passed to the game as it is, with zeroed meta, so
 * the game's own `deserialize` decides whether it can be used.
 */
export const SAVE_ENVELOPE_VERSION = 1;

export interface SaveMeta {
  readonly gameVersion: string;
  readonly activeMs: number;
  /** Epoch milliseconds. */
  readonly startedAt: number;
}

export interface SaveEnvelope {
  readonly envelope: typeof SAVE_ENVELOPE_VERSION;
  readonly game: unknown;
  readonly meta: SaveMeta;
}

export function wrapState(game: unknown, meta: SaveMeta): SaveEnvelope {
  return { envelope: SAVE_ENVELOPE_VERSION, game, meta: { gameVersion: meta.gameVersion, activeMs: meta.activeMs, startedAt: meta.startedAt } };
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The game state and meta of a stored session state (see the module comment for a non-envelope). */
export function unwrapState(stored: unknown, fallbackStartedAt: number): { game: unknown; meta: SaveMeta } {
  if (typeof stored === 'object' && stored !== null && (stored as { envelope?: unknown }).envelope === SAVE_ENVELOPE_VERSION) {
    const { game, meta } = stored as { game?: unknown; meta?: Record<string, unknown> };
    return {
      game,
      meta: {
        gameVersion: typeof meta?.gameVersion === 'string' ? meta.gameVersion : '0.0.0',
        activeMs: isFiniteNumber(meta?.activeMs) && meta.activeMs >= 0 ? meta.activeMs : 0,
        startedAt: isFiniteNumber(meta?.startedAt) ? meta.startedAt : fallbackStartedAt,
      },
    };
  }
  return { game: stored, meta: { gameVersion: '0.0.0', activeMs: 0, startedAt: fallbackStartedAt } };
}
