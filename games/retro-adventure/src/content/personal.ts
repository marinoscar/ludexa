/**
 * The owner's imported pack as a pack source (#96): the same allowlisted,
 * hash-checked reads as the bundled pack (`manifestPackSource`), from this
 * device's storage. A file that changed in storage fails its hash and the
 * game says so; it never plays different bytes.
 */
import { manifestPackSource } from '../runtime/assets';
import type { PackSource } from '../runtime/pack';
import type { PackManifest } from './manifest';
import { personalPackStore, type PersonalPackStore } from './personal-store';

let shared: PersonalPackStore | null = null;
export const sharedPersonalStore = (): PersonalPackStore => (shared ??= personalPackStore());

export function personalPackSource(manifest: PackManifest, store: PersonalPackStore = sharedPersonalStore()): PackSource {
  return manifestPackSource(manifest, (path) => store.read(path));
}

/** Whether a complete import is on this device; false on any storage error. */
export async function hasPersonalPack(store: PersonalPackStore = sharedPersonalStore()): Promise<boolean> {
  try {
    return (await store.manifest()) !== null;
  } catch {
    return false;
  }
}

/** The imported pack's title ("Prince of Persia" from `ludexa retro pack`), or null without a complete import. */
export async function personalPackTitle(store: PersonalPackStore = sharedPersonalStore()): Promise<string | null> {
  try {
    return (await store.manifest())?.title ?? null;
  } catch {
    return null;
  }
}
