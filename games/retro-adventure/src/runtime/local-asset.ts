/**
 * The game's one way to read bytes it shipped with (#81): a same-origin asset
 * URL that the build emitted (the bundled Practice pack). This is the only
 * `fetch` in games/retro-adventure/src, and the registry's architecture test
 * allows it in this file alone. Anything that is not a plain same-origin path
 * is refused before a request exists: no scheme, no `//host`, no `..`.
 */

/** True for a URL the build emitted next to the app: `/x`, `./x` or `x`, same origin. */
export function isLocalAssetUrl(url: string, base: string = globalThis.location?.href ?? 'http://localhost/'): boolean {
  if (typeof url !== 'string' || url.length === 0 || url.length > 2048) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return false; // any scheme: https:, http:, data:, blob:, file:, javascript:
  if (url.startsWith('//') || url.includes('\\')) return false;
  const path = url.split(/[?#]/, 1)[0]!;
  if (path.split('/').some((segment) => segment === '..')) return false;
  try {
    const resolved = new URL(url, base);
    return resolved.origin === new URL(base).origin;
  } catch {
    return false;
  }
}

export class LocalAssetError extends Error {
  constructor(
    readonly code: 'not_local' | 'not_found' | 'read_failed',
    readonly url: string,
  ) {
    super(`${code}: ${url}`);
    this.name = 'LocalAssetError';
  }
}

/** Reads a bundled same-origin asset; refuses anything else without making a request. */
export async function readLocalAsset(url: string): Promise<Uint8Array> {
  if (!isLocalAssetUrl(url)) throw new LocalAssetError('not_local', url);
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', redirect: 'error', cache: 'force-cache' });
  } catch {
    throw new LocalAssetError('read_failed', url);
  }
  if (!response.ok) throw new LocalAssetError('not_found', url);
  return new Uint8Array(await response.arrayBuffer());
}
