import type { SettingsPort } from '@ludexa/game-sdk';
import type { LocalStore, SettingScope } from '@ludexa/local-storage';

export interface LoadedSettingsPort extends SettingsPort {
  /** Resolves when every write so far reached storage (or failed). */
  flush(): Promise<void>;
}

/**
 * The SDK's `SettingsPort` for one profile and one game, read from a cache
 * loaded before the session starts (the SDK's `get` is synchronous).
 *
 * - `game.<gameId>.<key>` lives in the game scope of the profile, as `<key>`.
 * - Every other key (the shell's `ludexa.*`) lives in the profile scope.
 *
 * `set` updates the cache at once and writes in the background; a failed write
 * is reported to `onError` and the value stays in memory for this session.
 */
export async function loadSettingsPort(
  store: LocalStore,
  profileId: string,
  gameId: string,
  onError: (error: unknown) => void = () => undefined,
): Promise<LoadedSettingsPort> {
  const gamePrefix = `game.${gameId}.`;
  const gameScope: SettingScope = { kind: 'game', profileId, gameId };
  const profileScope: SettingScope = { kind: 'profile', profileId };
  const cache = new Map<string, unknown>();
  try {
    const [profileSettings, gameSettings] = await Promise.all([store.listSettings(profileScope), store.listSettings(gameScope)]);
    for (const setting of profileSettings) cache.set(setting.key, setting.value);
    for (const setting of gameSettings) cache.set(gamePrefix + setting.key, setting.value);
  } catch (error) {
    onError(error);
  }
  let pending: Promise<void> = Promise.resolve();
  return {
    get: (key) => cache.get(key),
    set(key, value) {
      cache.set(key, value);
      const [scope, storedKey] = key.startsWith(gamePrefix) ? [gameScope, key.slice(gamePrefix.length)] : [profileScope, key];
      const write = store.setSetting(scope, storedKey, value).then(
        () => undefined,
        (error: unknown) => onError(error),
      );
      pending = pending.then(() => write);
      return write;
    },
    flush: () => pending,
  };
}
