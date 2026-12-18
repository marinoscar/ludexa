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
/** A game's tile picture (#189). */
export interface GameTile {
  /** Inline SVG markup, 16:9, original art; never a link to anything outside the game. */
  readonly svg: string;
  /** What the picture shows, for screen readers. */
  readonly alt: string;
}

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
  /**
   * The game's tile on the home page (#189): original art bundled with the game, as
   * SVG markup (no remote URL: it shows offline), and the words that describe it.
   */
  readonly tile: GameTile;
  /** Defaults to 1. */
  readonly minPlayers?: number;
}
