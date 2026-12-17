import type { GameEngine } from './engine';
import type { GameManifest } from './manifest';
import type { GameResultRecord } from './ports';
import type { GameServices } from './services';
import type { GameTheme } from './theme';

/** What a game view receives. The SDK imposes no renderer. */
export interface GameViewProps<State, Action> {
  readonly state: State;
  readonly dispatch: (action: Action) => void;
  readonly services: GameServices;
  readonly theme: GameTheme;
  readonly manifest: GameManifest;
  /**
   * The session's active play time in milliseconds (the controller's `activeMs()`),
   * for a timer on screen. Optional: a host that has no session clock omits it and
   * the view hides its timer. Never used by rules.
   */
  readonly activeMs?: () => number;
  /**
   * Start a new game, as the host's own New game control does (a keyboard shortcut in
   * the view, #23). Optional: a host without one omits it and the view offers none.
   * The view asks the player first when the game in progress would be lost.
   */
  readonly onNewGame?: () => void;
  /**
   * Restart this deal: a new session with the same seed (and, when given, the same
   * options), as the results screen offers (#24). Optional: a host without one omits it.
   * The view asks first when the game in progress would be lost.
   */
  readonly onRestart?: (request: { readonly seed: number; readonly options?: unknown }) => void;
  /** Leave the game for the library (the results screen's "Back to library"). Optional. */
  readonly onExit?: () => void;
  /**
   * The profile's results of this game recorded before this session, newest first, read
   * from local storage only (the results screen's personal best and streak, #24).
   * Optional: a host without results omits it and the view shows none of them.
   */
  readonly pastResults?: () => Promise<readonly GameResultRecord[]>;
}

/**
 * A view component: any function of props. A React function component fits
 * (the shell renders it with React), so the SDK needs no React at runtime.
 * Declared bivariantly so a module typed for its own State fits a registry slot.
 */
export type ViewComponent<P> = { bivarianceHack(props: P): unknown }['bivarianceHack'];

/** What the library needs to describe a saved game: a `StoredSave` fits. */
export interface SaveSummaryInput {
  readonly state: unknown;
  readonly saveSchemaVersion: number;
  readonly mode: string;
  readonly activeMs: number;
}

/**
 * A saved game in progress, as the library's "Resume" card shows it: the mode,
 * the moves and the active time. A game may add fields (score, deal).
 */
export interface SaveSummary {
  /** The mode's label, for example "Draw 3". */
  readonly modeLabel: string;
  readonly moves: number;
  readonly activeMs: number;
  /** One line for the card, for example "Draw 3 · 24 moves · 3:05". */
  readonly text: string;
}

/** A game as the registry and the shell see it. */
export interface GameModule<State = unknown, Action = unknown, Options = unknown, Result = unknown> {
  readonly manifest: GameManifest;
  readonly engine: GameEngine<State, Action, Options, Result>;
  /** Options for a new game in a mode (defaults to `{}`). */
  readonly defaultOptions?: (mode: string) => Options;
  /**
   * Describe a saved game for the library card, or null when the save cannot be
   * read (the shell then sets it aside; it never deletes it). Pure: no storage.
   */
  readonly summarizeSave?: (save: SaveSummaryInput) => SaveSummary | null;
  /**
   * The result of a played attempt the player ends without finishing it (new game,
   * restart), or null when it does not count. The host passes it to the controller's
   * `abandon({ result })`, which records it once (#24). Pure.
   */
  readonly abandonResult?: (state: State) => Result | null;
  /**
   * The view shows its own results screen when the game is finished (#24), so the host
   * shows no "Game over" bar of its own.
   */
  readonly showsResults?: boolean;
  /**
   * The view, loaded lazily for startup time only: every module is in the
   * bundle, the APK and the precache, never fetched from anywhere.
   */
  readonly loadView: () => Promise<{ default: ViewComponent<GameViewProps<State, Action>> }>;
}
