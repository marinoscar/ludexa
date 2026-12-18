/**
 * The practice pack bundled with the game (#82): the original, CC0 fixture
 * pack (`fixtures/pack-original`, #78). The bundler emits every file as a
 * same-origin asset, so it is in the web bundle, the APK and the precache and
 * plays with no network. Only the view imports this module, so none of it is
 * in the library's first chunk.
 */
import { parsePackManifest, type PackManifest } from './manifest';
import { bundledPackSource } from '../runtime/assets';
import { readBundledAsset } from '../runtime/local-asset';
import type { PackSource } from '../runtime/pack';

import packUrl from '../../fixtures/pack-original/pack.json?url';

/** The bundled practice pack's id (`fixtures/pack-original/pack.json`; a test pins it). */
export { PRACTICE_PACK_ID } from '../campaign/state';

const ROOT = '../../fixtures/pack-original/';
const files = import.meta.glob('../../fixtures/pack-original/assets/**/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

/** Manifest path (`assets/...`) → the URL the build emitted for it. */
export const PRACTICE_PACK_URLS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(files).map(([key, url]) => [key.slice(ROOT.length), url])),
);

let manifest: Promise<PackManifest> | null = null;

/** The bundled practice pack's manifest, read once. */
export function practicePackManifest(): Promise<PackManifest> {
  manifest ??= readBundledAsset(packUrl).then((bytes) => parsePackManifest(JSON.parse(new TextDecoder().decode(bytes))));
  manifest.catch(() => (manifest = null));
  return manifest;
}

/** The practice pack as a verified pack source. */
export async function practicePackSource(): Promise<PackSource> {
  return bundledPackSource(await practicePackManifest(), PRACTICE_PACK_URLS);
}
