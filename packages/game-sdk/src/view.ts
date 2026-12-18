import type { PersistStatus } from './controller';
import type { GameEngine } from './engine';
import type { GameManifest } from './manifest';
import type { GameResultRecord } from './ports';
import type { GameServices, GameSettings } from './services';
import type { GameStatistics } from './statistics';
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
   *
   * With `request.mode` naming another of the game's modes, the host opens that mode
   * instead (its game in progress, if it has one, else a new deal) and keeps the game
   * of this mode saved: one game in progress per profile and mode. Without it, the
   * game in progress ends and a new one is dealt in the same mode, with options read
   * from the settings at that moment (`GameModule.defaultOptions`).
   */
  readonly onNewGame?: (request?: NewGameRequest) => void;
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
  /**
   * Whether the game's latest state is on the device (the controller's snapshot), for a
   * view that shows it (a pause menu's "Saved"). Optional: a host without it omits it.
   */
  readonly saveStatus?: PersistStatus;
  /**
   * Write the latest state now and resolve whether it is saved (a "Save and exit" that
   * leaves only once the save is confirmed). Optional, like `saveStatus`.
   */
  readonly save?: () => Promise<boolean>;
}

/** What a view asks of the host's New game (`GameViewProps.onNewGame`). */
export interface NewGameRequest {
  /** Another of the game's modes to open; omitted: a new game in this mode. */
  readonly mode?: string;
}

/**
 * What a game's settings sheet receives when the host shows it outside a game (the
 * game's page). The sheet reads and writes the player's settings for this game and
 * profile; nothing it changes touches a game in progress.
 */
export interface GameSettingsViewProps {
  readonly settings: GameSettings;
  readonly theme: GameTheme;
  readonly manifest: GameManifest;
  /** Close the sheet (its Close button and Esc). */
  readonly onClose: () => void;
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
  /**
   * Options for a new game in a mode (defaults to `{}`). The host passes the player's
   * settings for this game and profile, so a new game can follow saved preferences (a
   * scoring choice); a resumed game keeps the options it was dealt with.
   */
  readonly defaultOptions?: (mode: string, settings: GameSettings) => Options;
  /**
   * The mode a new game opens in when the player names none (the library's Play),
   * from the player's settings. An unknown answer, or none, means the first mode.
   */
  readonly defaultMode?: (settings: GameSettings) => string;
  /**
   * Describe a saved game for the library card, or null when the save cannot be
   * read (the shell then sets it aside; it never deletes it). Pure: no storage.
   */
  readonly summarizeSave?: (save: SaveSummaryInput) => SaveSummary | null;
  /**
   * One line the library's Resume card and the game's page show for a saved game in
   * progress, from the save alone (for example "Classic · Level 2 · 3:05 · Resume from
   * start of level": where a resume really starts). Null when the save cannot be read;
   * the card then names the mode. Optional; pure: no storage.
   */
  readonly resumeLine?: (save: Omit<SaveSummaryInput, 'activeMs'>) => string | null;
  /**
   * The result of a played attempt the player ends without finishing it (new game,
   * restart), or null when it does not count. The host passes it to the controller's
   * `abandon({ result })`, which records it once (#24). Pure.
   */
  readonly abandonResult?: (state: State) => Result | null;
  /**
   * The question the host's New game asks before it ends this game in progress (#93), for
   * example "Start a new campaign? Your Classic campaign on level 4 ends.", or null when
   * nothing would be lost. Optional: without it the host asks only when `abandonResult`
   * would record a loss. Pure.
   */
  readonly newGameQuestion?: (state: State) => string | null;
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
  /**
   * The game's settings sheet, for the host to show outside a game (the game's page).
   * Optional; bundled like the view, never fetched.
   */
  readonly loadSettingsView?: () => Promise<{ default: ViewComponent<GameSettingsViewProps> }>;
  /**
   * The game's statistics and achievements (#27) from one profile's results of this game
   * (any order; the host passes every one it has). `resetAt` is the profile's
   * `statsResetAt(settings)`: statistics count only later results; achievements count
   * every result, so a reset never takes one away. Pure and deterministic: the same
   * results give the same numbers and the same earned dates, however often they are read.
   */
  readonly statistics?: (results: readonly GameResultRecord[], resetAt: number | null) => GameStatistics;
  /**
   * One line for the library card from the profile's results and settings (#27), for
   * example "Draw 1 · Standard: best 620 · streak 2", or null when there is nothing to say
   * yet. Pure.
   */
  readonly resultsSummary?: (results: readonly GameResultRecord[], settings: Pick<GameSettings, 'get'>) => string | null;
  /**
   * What the library card says about playing it now (#82), read from this device only,
   * never the network. Optional: a game with everything bundled omits it.
   */
  readonly availability?: () => Promise<GameAvailability>;
  /**
   * The game's files from the server (E04, #164): for a game whose content is a game
   * pack, the type of pack it takes and the installer the shell hands a downloaded pack
   * to. The shell lists, downloads and checks the pack (sha256) with the player's
   * session; the game never reads the session or the network. Loaded lazily.
   */
  readonly packs?: GamePackSlot;
}

/** Which game pack type a game takes, and its installer (loaded only when needed). */
export interface GamePackSlot {
  /** The pack type id the server builds, for example "retro-adventure". */
  readonly typeId: string;
  readonly load: () => Promise<GamePackInstaller>;
}

/**
 * A game's side of a server pack. The shell calls `install` only while the game is not
 * open, with bytes whose sha256 it has already checked against the server's list; the
 * game still validates the archive itself and refuses one it cannot use (it throws).
 */
export interface GamePackInstaller {
  /** The sha256 of the server pack on this device, or null when none is (an own import is not one). */
  installed(): Promise<{ readonly sha256: string } | null>;
  /** Validates and stores the pack, replacing whatever pack the game had. Throws on refusal. */
  install(archive: Uint8Array, info: { readonly sha256: string; readonly version: number }): Promise<void>;
  /** Removes the server pack from this device (the server no longer lists it). */
  remove(): Promise<void>;
}

/**
 * Whether a game can be played now, as its library card says it. For a game whose
 * content the player brings (an imported file), `ready` is false until it is there;
 * the card never claims more than `label` says. Data only: the shell shows it.
 */
export interface GameAvailability {
  /** One short line for an action the card offers, for example "Choose a deck". */
  readonly label: string;
  /** True when every mode plays with what is on this device. */
  readonly ready: boolean;
  /**
   * The name the library card, the resume card and the play screen show instead of
   * the manifest's (#187): the game's own data on this device, for example the title
   * of the game files a server added. Omitted: the manifest's name.
   */
  readonly title?: string;
  /**
   * A button the card shows that opens the game's settings sheet on its page (#96: "Import
   * your game files"). Only for a game with `loadSettingsView`.
   */
  readonly action?: { readonly label: string };
}

/** The mode and options a host opens a game with (`newGameSetup`). */
export interface NewGameSetup<Options> {
  readonly mode: string;
  readonly options: Options;
}

/**
 * The mode and options a host opens a game with: the mode the player asked for when
 * it is one of the game's, else the game's `defaultMode` from the settings when that
 * is one of its modes, else the first mode; the options are `defaultOptions(mode,
 * settings)`, or `{}`. Pure; the settings are read, never written.
 */
export function newGameSetup<Options>(
  game: Pick<GameModule<unknown, unknown, Options>, 'manifest' | 'defaultOptions' | 'defaultMode'>,
  settings: GameSettings,
  requested?: string | null,
): NewGameSetup<Options> {
  const modes = game.manifest.modes.map((m) => m.id);
  const known = (mode: string | null | undefined): mode is string => typeof mode === 'string' && modes.includes(mode);
  let mode = modes[0] ?? '';
  if (known(requested)) mode = requested;
  else {
    const preferred = game.defaultMode?.(settings);
    if (known(preferred)) mode = preferred;
  }
  const options = game.defaultOptions ? game.defaultOptions(mode, settings) : ({} as Options);
  return { mode, options };
}
