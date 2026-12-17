import type { GameTheme } from './theme';

/** One way to play a game (for example `classic` or `draw-three`). */
export interface GameMode {
  /** Stable, kebab-case, unique within the game; stored in every save. */
  readonly id: string;
  /** Shown to the player. */
  readonly label: string;
}

/**
 * What a game declares about itself (VISION §5.2). The registry validates it
 * at build time (`defineRegistry`).
 */
export interface GameManifest {
  /** Stable, kebab-case, never reused, never renamed: saves and results key on it. */
  readonly id: string;
  /** Display name. */
  readonly name: string;
  /** Semantic version of the game module (`1.2.3`). */
  readonly version: string;
  /**
   * Version of the serialized state. Bump it when `serialize` changes shape and
   * teach `deserialize` (through `migrate`) to read every older version.
   */
  readonly saveSchemaVersion: number;
  /** Library shelf, for example `cards` or `numbers`. */
  readonly category: string;
  /** At least one mode. */
  readonly modes: readonly GameMode[];
  /** Every Ludexa game plays fully offline. Not a setting. */
  readonly offline: true;
  /** The game's own color scheme; its library card wears it. */
  readonly theme: GameTheme;
  /** One or two sentences for the library card. */
  readonly description: string;
  /** Defaults to 1. */
  readonly minPlayers?: number;
}
