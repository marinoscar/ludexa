/**
 * The allowlisted asset resolver (#81). Every asset the legacy runtime asks
 * for is a key: exactly a path the active pack's manifest lists (case and all).
 * A key that looks like a URL, climbs a directory or is not listed is refused
 * and reported; there is no network fallback. Reads are checked against the
 * manifest's size and SHA-256 before the runtime sees a byte.
 */
import { isSafePackPath, PackManifestError, verifyPackFile, webCryptoSha256, type PackManifest, type Sha256 } from '../content/manifest';
import type { PackSource } from './pack';
import { readBundledAsset } from './local-asset';

export type AssetKeyProblem = 'remote' | 'traversal' | 'not_allowed' | 'unknown';

/** Why a key is refused, or null when the manifest lists it exactly. */
export function checkAssetKey(manifest: PackManifest, key: unknown): AssetKeyProblem | null {
  if (typeof key !== 'string' || key.length === 0) return 'not_allowed';
  if (/^[a-z][a-z0-9+.-]*:/i.test(key) || key.startsWith('//')) return 'remote';
  if (key.split(/[\\/]/).some((s) => s === '..' || s === '.') || key.startsWith('/') || key.includes('\\')) return 'traversal';
  if (!isSafePackPath(key)) return 'not_allowed';
  return manifest.files.some((f) => f.path === key) ? null : 'unknown';
}

export class AssetKeyError extends Error {
  constructor(
    readonly problem: AssetKeyProblem,
    readonly key: string,
  ) {
    super(`${problem}: ${key}`);
    this.name = 'AssetKeyError';
  }
}

/** Reads one listed file's bytes; the two sources are the bundled pack and the owner's import. */
export type ReadBytes = (path: string) => Promise<Uint8Array>;

/**
 * A pack source that reads only manifest keys and verifies each file.
 * `read` decides where bytes come from; this decides which bytes are allowed.
 */
export function manifestPackSource(manifest: PackManifest, read: ReadBytes, sha256: Sha256 = webCryptoSha256): PackSource {
  return {
    id: manifest.contentPackId,
    version: manifest.contentVersion,
    list: () => manifest.files.map((f) => f.path),
    read: async (path) => {
      const problem = checkAssetKey(manifest, path);
      if (problem) throw new AssetKeyError(problem, path);
      const bytes = await read(path);
      await verifyPackFile(manifest, path, bytes, sha256);
      return bytes;
    },
  };
}

/**
 * The bundled pack: each manifest path maps to the same-origin URL the build
 * emitted for it. A path without an emitted URL is a build error, caught here.
 */
export function bundledPackSource(manifest: PackManifest, urls: Readonly<Record<string, string>>, sha256: Sha256 = webCryptoSha256): PackSource {
  const missing = manifest.files.map((f) => f.path).filter((p) => !(p in urls));
  if (missing.length > 0) throw new PackManifestError('not_listed', `no bundled URL for ${missing[0]}`);
  return manifestPackSource(manifest, (path) => readBundledAsset(urls[path]!), sha256);
}
