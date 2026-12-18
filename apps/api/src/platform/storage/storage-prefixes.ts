// The app's object-storage key prefixes. Declare every prefix a writer of this
// app uses, or `npm run storage:purge` (and the factory reset) leaves its
// objects in the bucket. A prefix is lowercase segments with exactly one
// trailing `/`, and must not overlap another registered prefix.
import type { StorageKeyPrefixDef } from '@marinoscar/platform-api/storage';

/**
 * The minimal example: where files attached to a note would live,
 * `note-attachments/<userId>/...`. Build a key with `buildObjectKey`, never by
 * hand. Delete it with the sample feature.
 */
export const NOTE_ATTACHMENTS_KEY_PREFIX: StorageKeyPrefixDef = {
  id: 'note-attachments',
  prefix: 'note-attachments/',
  owner: 'notes',
  scope: 'user',
  description: 'Files attached to a note, under note-attachments/<userId>/',
};

/**
 * Game packs (#161, epic #158): `game-packs/sources/<id>.zip` holds an uploaded
 * source until its build ends; `game-packs/packs/<packId>/<sha256>.zip` is a
 * built pack devices download. Deployment-wide: a pack belongs to no user or
 * organization.
 */
export const GAME_PACKS_KEY_PREFIX: StorageKeyPrefixDef = {
  id: 'game-packs',
  prefix: 'game-packs/',
  owner: 'game-packs',
  scope: 'deployment',
  description: 'Game packs: uploaded sources (sources/) and built packs (packs/<packId>/)',
};

/** Every prefix this app adds. Append here. */
export const APP_STORAGE_KEY_PREFIXES: readonly StorageKeyPrefixDef[] = [NOTE_ATTACHMENTS_KEY_PREFIX, GAME_PACKS_KEY_PREFIX];
