/**
 * The pack-type registry (#160). A game whose files the owner supplies
 * registers its type once; the CLI, the server job and the tests look it up by
 * id. Ids are unique: registering one twice is a mistake, not an override.
 * The built-in types are in the map from the start (no import-time side
 * effect, so loading this module twice cannot register anything twice).
 */
import type { PackType } from './pack-type.js';
import { doomPackType } from './doom.js';
import { dosGamesPackType } from './dos-games.js';
import { retroAdventurePackType } from './retro-adventure-type.js';
import { scummvmPackType } from './scummvm.js';

/** The built-in types: the games Ludexa ships whose files the owner supplies. */
const types = new Map<string, PackType>([
  [retroAdventurePackType.id, retroAdventurePackType],
  [dosGamesPackType.id, dosGamesPackType],
  [doomPackType.id, doomPackType],
  [scummvmPackType.id, scummvmPackType],
]);

/** Registers a pack type; returns a function that removes it again (for tests). */
export function registerPackType(type: PackType): () => void {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(type.id)) throw new Error(`Pack type id "${type.id}" must be lowercase letters, digits and "-".`);
  if (types.has(type.id)) throw new Error(`Pack type "${type.id}" is already registered.`);
  types.set(type.id, type);
  return () => {
    if (types.get(type.id) === type) types.delete(type.id);
  };
}

/** The registered type with this id, or `undefined`. */
export function findPackType(id: string): PackType | undefined {
  return types.get(id);
}

/** Every registered type, in registration order. */
export function packTypes(): readonly PackType[] {
  return [...types.values()];
}
