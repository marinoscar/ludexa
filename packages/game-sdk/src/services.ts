import type { Clock } from './clock';
import { systemClock } from './clock';
import type { AudioPort, HapticsPort, SettingsPort } from './ports';
import { SETTINGS_KEYS } from './ports';
import type { Rng } from './rng';

/** A game's own settings, namespaced under `game.<gameId>.`. */
export interface GameSettings {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void | Promise<void>;
}

/** What a game view receives from the platform besides state and dispatch. */
export interface GameServices {
  readonly settings: GameSettings;
  /** Plays a bundled sound unless the player switched sound off. */
  playSound(soundId: string): void;
  /** Vibrates unless the player switched haptics off. */
  vibrate(pattern: number | readonly number[]): void;
  readonly clock: Clock;
  /** Randomness for presentation only (an animation jitter). Rules use the engine's own RNG. */
  readonly rng: Rng;
}

export interface CreateGameServicesOptions {
  readonly gameId: string;
  readonly settings: SettingsPort;
  readonly rng: Rng;
  readonly clock?: Clock;
  readonly audio?: AudioPort;
  readonly haptics?: HapticsPort;
}

const noAudio: AudioPort = { play: () => undefined };
const noHaptics: HapticsPort = { vibrate: () => undefined };

/**
 * One game's settings over the app's `SettingsPort`: `key` is stored as
 * `game.<gameId>.<key>`. A host uses it where there is no session (a settings
 * sheet on the game's page, a new game's `defaultMode` and `defaultOptions`).
 */
export function createGameSettings(gameId: string, settings: SettingsPort): GameSettings {
  const prefix = `game.${gameId}.`;
  return {
    get<T>(key: string, fallback: T): T {
      const value = settings.get(prefix + key);
      return value === undefined ? fallback : (value as T);
    },
    set: (key, value) => settings.set(prefix + key, value),
  };
}

/** Build the services for one game. Audio and haptics are no-ops unless given. */
export function createGameServices(options: CreateGameServicesOptions): GameServices {
  const { gameId, settings, rng } = options;
  const audio = options.audio ?? noAudio;
  const haptics = options.haptics ?? noHaptics;
  return {
    settings: createGameSettings(gameId, settings),
    playSound(soundId) {
      if (settings.get(SETTINGS_KEYS.sound) !== false) audio.play(soundId);
    },
    vibrate(pattern) {
      if (settings.get(SETTINGS_KEYS.haptics) !== false) haptics.vibrate(pattern);
    },
    clock: options.clock ?? systemClock,
    rng,
  };
}
