import { defineRegistry } from './define';
import { GAME_MODULES } from './games';

export type { AnyGameModule, GameRegistry } from './define';
export { RegistryError, defineRegistry, gameManifestSchema, moduleProblems } from './define';

/** The registry of every game in this build (validated at import). */
export const registry = defineRegistry(GAME_MODULES);
export const getGame = registry.getGame;
export const listGames = registry.listGames;
