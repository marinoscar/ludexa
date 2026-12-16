import type { Rng } from './rng';

/** Something that happened during `reduce` a view may react to (a sound, an animation). Data only. */
export interface GameEvent {
  readonly type: string;
  readonly payload?: unknown;
}

/** An accepted action: the next state and optional events. */
export interface ReduceAccepted<State> {
  readonly state: State;
  readonly events?: readonly GameEvent[];
}

/** A refused action: the state is unchanged. */
export interface ReduceRefused {
  readonly error: string;
}

export type ReduceResult<State> = ReduceAccepted<State> | ReduceRefused;

/** True when `reduce` refused the action. */
export function isRefused<State>(result: ReduceResult<State>): result is ReduceRefused {
  return typeof (result as ReduceRefused).error === 'string';
}

/**
 * Thrown by `deserialize` (and by the SDK) when a decoded, imported or migrated
 * state is not a valid state of the game. Never use such a state.
 */
export class InvalidStateError extends Error {
  readonly code = 'invalid_state' as const;
  constructor(
    message: string,
    readonly gameId?: string,
  ) {
    super(message);
    this.name = 'InvalidStateError';
  }
}

/**
 * The rules of a game (VISION §5.2). Pure: no wall clock, no storage, no
 * network, no framework, no `Math.random`. Randomness comes only from the `Rng`
 * given to `create`; an engine that needs randomness later keeps it in its state
 * (a pre-shuffled deck, or `rng.state()` to resume the sequence).
 */
export interface GameEngine<State, Action, Options, Result> {
  /** A new game. The same options and seed give the same state. */
  create(options: Options, rng: Rng): State;
  /** Apply an action. An illegal action returns `{ error }` and changes nothing. Never mutate `state`. */
  reduce(state: State, action: Action): ReduceResult<State>;
  /** Type guard: is this value a complete, consistent state of this game? */
  validate(state: unknown): state is State;
  /** A JSON-safe copy of the state, in the shape of the manifest's `saveSchemaVersion`. */
  serialize(state: State): unknown;
  /**
   * Read a serialized state written with `saveSchemaVersion`. Must validate
   * before returning and throw `InvalidStateError` when it is not valid.
   * Use `decodeState` to get migration and validation for free.
   */
  deserialize(data: unknown, saveSchemaVersion: number): State;
  /** True once the game is over. */
  isFinished(state: State): boolean;
  /** The result: non-null exactly when `isFinished` is true. */
  getResult(state: State): Result | null;
  /**
   * Upgrade a payload written with an older `saveSchemaVersion` to the current
   * one. Called by `decodeState` for `fromVersion < manifest.saveSchemaVersion`.
   */
  migrate?(data: unknown, fromVersion: number): unknown;
}

/**
 * A helper engines use to implement `deserialize`: refuses a version newer than
 * the game knows, runs `migrate` for an older one, then validates.
 */
export function decodeState<State>(
  engine: Pick<GameEngine<State, unknown, unknown, unknown>, 'validate' | 'migrate'>,
  data: unknown,
  saveSchemaVersion: number,
  currentVersion: number,
  gameId?: string,
): State {
  if (!Number.isInteger(saveSchemaVersion) || saveSchemaVersion < 1) {
    throw new InvalidStateError(`Unknown save schema version ${String(saveSchemaVersion)}`, gameId);
  }
  if (saveSchemaVersion > currentVersion) {
    throw new InvalidStateError(
      `Save schema version ${saveSchemaVersion} is newer than this game (${currentVersion})`,
      gameId,
    );
  }
  let payload = data;
  if (saveSchemaVersion < currentVersion) {
    if (!engine.migrate) {
      throw new InvalidStateError(`No migration from save schema version ${saveSchemaVersion}`, gameId);
    }
    try {
      payload = engine.migrate(data, saveSchemaVersion);
    } catch (error) {
      if (error instanceof InvalidStateError) throw error;
      throw new InvalidStateError(`Migration from version ${saveSchemaVersion} failed`, gameId);
    }
  }
  if (!engine.validate(payload)) {
    throw new InvalidStateError('The saved state is not a valid state of this game', gameId);
  }
  return payload;
}
