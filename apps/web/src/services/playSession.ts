import { createGameController, createGameServices, createGameSettings, createRng, newGameSetup, randomSeed, type GameController, type GameServices, type SessionSnapshot } from '@ludexa/game-sdk';
import type { AnyGameModule } from '@ludexa/game-registry';
import type { LocalStore } from '@ludexa/local-storage';

import { createResilientSaveStore } from './resilientSaveStore';
import { createSaveStore } from './saveStore';
import { loadSettingsPort, type LoadedSettingsPort } from './settingsPort';

export interface PlaySession {
  readonly controller: GameController<unknown, unknown, unknown>;
  readonly services: GameServices;
  readonly settings: LoadedSettingsPort;
  /** Saves and settings this session writes go to memory only (storage failed). */
  readonly degraded: () => boolean;
  /** The mode this session plays (the one asked for, else the player's preferred mode). */
  readonly mode: string;
}

export interface OpenPlaySessionOptions {
  readonly game: AnyGameModule;
  readonly store: LocalStore;
  readonly profileId: string;
  /**
   * The mode asked for (the play route's `?mode=`). Missing or unknown: the game's
   * `defaultMode` from the player's settings, else its first mode.
   */
  readonly mode?: string | null;
  /** Called once when storage fails and the game continues in memory. */
  readonly onStorageFailure?: (error: unknown) => void;
  readonly onSnapshot?: (snapshot: SessionSnapshot<unknown, unknown>) => void;
  /**
   * Deal this seed when a new game starts (restart this deal, #24). The mode's active
   * save, if any, is still resumed first.
   */
  readonly seed?: number;
  /** New-game options instead of the module's `defaultOptions(mode)` (restart keeps the game's own). */
  readonly options?: unknown;
}

/** Starts run one after another: two quick mounts (React's StrictMode, a double tap) resume one save, never deal two. */
let startQueue: Promise<unknown> = Promise.resolve();

/**
 * Opens one game session for the play page: the settings preloaded (the SDK
 * reads them synchronously), the save store over local storage wrapped so a
 * storage failure keeps the game playing in memory, the controller started
 * (resume or deal). Lifecycle (background, foreground, flush) is the page's.
 */
export async function openPlaySession(options: OpenPlaySessionOptions): Promise<PlaySession & { resumed: boolean }> {
  const { game, store, profileId } = options;
  let reported = false;
  const report = (error: unknown) => {
    if (reported) return;
    reported = true;
    options.onStorageFailure?.(error);
  };
  const settings = await loadSettingsPort(store, profileId, game.manifest.id, report);
  const services = createGameServices({ gameId: game.manifest.id, settings, rng: createRng(randomSeed()) });
  // The player's saved choices pick the mode and a new deal's options (#26); a resumed game keeps its own.
  const { mode, options: gameOptions } = newGameSetup(game, services.settings, options.mode);
  const saveStore = createResilientSaveStore(createSaveStore(store), report);
  const controller = createGameController({
    manifest: game.manifest,
    engine: game.engine,
    store: saveStore,
    profileId,
    mode,
    // Restart this deal (#24) keeps the game's own options; otherwise the player's settings.
    options: options.options ?? gameOptions,
  });
  if (options.onSnapshot) controller.subscribe(options.onSnapshot);
  const started = startQueue.then(() => controller.start(options.seed === undefined ? undefined : { seed: options.seed }));
  startQueue = started.catch(() => undefined);
  const { resumed } = await started;
  return { controller, services, settings, degraded: () => saveStore.degraded, resumed, mode };
}

/**
 * The mode the play route opens when it names none (the library's Play): the game's
 * `defaultMode` from the player's settings, else its first mode. Read from local
 * storage only; a storage failure gives the first mode.
 */
export async function preferredPlayMode(game: AnyGameModule, store: LocalStore, profileId: string): Promise<string> {
  const port = await loadSettingsPort(store, profileId, game.manifest.id);
  return newGameSetup(game, createGameSettings(game.manifest.id, port)).mode;
}
