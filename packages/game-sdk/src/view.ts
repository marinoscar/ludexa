import type { GameEngine } from './engine';
import type { GameManifest } from './manifest';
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
}

/**
 * A view component: any function of props. A React function component fits
 * (the shell renders it with React), so the SDK needs no React at runtime.
 * Declared bivariantly so a module typed for its own State fits a registry slot.
 */
export type ViewComponent<P> = { bivarianceHack(props: P): unknown }['bivarianceHack'];

/** A game as the registry and the shell see it. */
export interface GameModule<State = unknown, Action = unknown, Options = unknown, Result = unknown> {
  readonly manifest: GameManifest;
  readonly engine: GameEngine<State, Action, Options, Result>;
  /** Options for a new game in a mode (defaults to `{}`). */
  readonly defaultOptions?: (mode: string) => Options;
  /**
   * The view, loaded lazily for startup time only: every module is in the
   * bundle, the APK and the precache, never fetched from anywhere.
   */
  readonly loadView: () => Promise<{ default: ViewComponent<GameViewProps<State, Action>> }>;
}
