/**
 * The content pack manifest (`pack.json`, format `ludexa-retro-pack/1`): one
 * schema for the bundled practice pack (#78) and the owner's import (#96).
 * A pack is data only. Its manifest lists every file with its size and
 * SHA-256; a file that is not listed, or whose bytes do not match, is refused.
 */

export const PACK_FORMAT = 'ludexa-retro-pack/1';

/** The only file types a pack may hold (spec §9: images, data, a font, audio). */
export const PACK_EXTENSIONS = ['png', 'json', 'fnt', 'wav', 'ogg', 'mp3'] as const;

/** Upper bounds that keep a hostile pack from exhausting memory (spec §9). */
export const PACK_LIMITS = {
  files: 1000,
  fileBytes: 16 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
  levels: 99,
} as const;

export interface PackFileEntry {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface PackManifest {
  readonly format: typeof PACK_FORMAT;
  readonly contentPackId: string;
  readonly contentVersion: string;
  readonly title: string;
  /** `practice`: the bundled original pack; `personal`: the owner's own import. */
  readonly kind: 'practice' | 'personal';
  readonly license?: string;
  readonly levels: readonly { readonly number: number; readonly name: string }[];
  readonly files: readonly PackFileEntry[];
}

export type PackManifestErrorCode =
  | 'not_an_object'
  | 'wrong_format'
  | 'bad_field'
  | 'bad_path'
  | 'bad_extension'
  | 'duplicate_path'
  | 'too_many_files'
  | 'too_large'
  | 'bad_hash'
  | 'not_listed'
  | 'size_mismatch'
  | 'hash_mismatch';

export class PackManifestError extends Error {
  constructor(
    readonly code: PackManifestErrorCode,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'PackManifestError';
  }
}

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
const HEX64 = /^[0-9a-f]{64}$/;
/** Relative, forward slashes, no `.`/`..` segments, no leading slash, nothing outside `assets/`. */
const SAFE_PATH = /^assets\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}\/){0,3}[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, field: string, max = 120): string => {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) throw new PackManifestError('bad_field', field);
  return v;
};

/** True when a path is one a pack may use. */
export function isSafePackPath(path: string): boolean {
  if (!SAFE_PATH.test(path)) return false;
  if (path.split('/').some((segment) => segment === '.' || segment === '..' || segment.startsWith('.'))) return false;
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return (PACK_EXTENSIONS as readonly string[]).includes(ext);
}

/** Parses and checks a manifest; throws `PackManifestError` with a closed code. */
export function parsePackManifest(value: unknown): PackManifest {
  if (!isObject(value)) throw new PackManifestError('not_an_object', 'pack.json');
  if (value.format !== PACK_FORMAT) throw new PackManifestError('wrong_format', String(value.format));
  const contentPackId = text(value.contentPackId, 'contentPackId', 64);
  if (!ID.test(contentPackId)) throw new PackManifestError('bad_field', 'contentPackId');
  const contentVersion = text(value.contentVersion, 'contentVersion', 32);
  if (!VERSION.test(contentVersion)) throw new PackManifestError('bad_field', 'contentVersion');
  const title = text(value.title, 'title');
  if (value.kind !== 'practice' && value.kind !== 'personal') throw new PackManifestError('bad_field', 'kind');
  const license = value.license === undefined ? undefined : text(value.license, 'license', 64);

  if (!Array.isArray(value.levels) || value.levels.length === 0 || value.levels.length > PACK_LIMITS.levels) throw new PackManifestError('bad_field', 'levels');
  const levels = value.levels.map((l, i) => {
    if (!isObject(l) || !Number.isInteger(l.number) || (l.number as number) < 1 || (l.number as number) > PACK_LIMITS.levels) throw new PackManifestError('bad_field', `levels[${i}]`);
    return { number: l.number as number, name: text(l.name, `levels[${i}].name`, 80) };
  });

  if (!Array.isArray(value.files)) throw new PackManifestError('bad_field', 'files');
  if (value.files.length > PACK_LIMITS.files) throw new PackManifestError('too_many_files', String(value.files.length));
  const seen = new Set<string>();
  let total = 0;
  const files = value.files.map((f, i): PackFileEntry => {
    if (!isObject(f) || typeof f.path !== 'string') throw new PackManifestError('bad_field', `files[${i}]`);
    const path = f.path;
    if (!SAFE_PATH.test(path) || path.split('/').some((s) => s === '..' || s === '.' || s.startsWith('.'))) throw new PackManifestError('bad_path', path);
    if (!isSafePackPath(path)) throw new PackManifestError('bad_extension', path);
    if (seen.has(path)) throw new PackManifestError('duplicate_path', path);
    seen.add(path);
    if (!Number.isInteger(f.bytes) || (f.bytes as number) < 0 || (f.bytes as number) > PACK_LIMITS.fileBytes) throw new PackManifestError('too_large', path);
    total += f.bytes as number;
    if (total > PACK_LIMITS.totalBytes) throw new PackManifestError('too_large', 'pack');
    if (typeof f.sha256 !== 'string' || !HEX64.test(f.sha256)) throw new PackManifestError('bad_hash', path);
    return { path, bytes: f.bytes as number, sha256: f.sha256 };
  });

  return { format: PACK_FORMAT, contentPackId, contentVersion, title, kind: value.kind, license, levels, files };
}

export type Sha256 = (bytes: Uint8Array) => Promise<string>;

/** SHA-256 with Web Crypto (browsers, the Android WebView and Node). */
export const webCryptoSha256: Sha256 = async (bytes) => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** Checks one file against the manifest; throws on an unlisted path, a wrong size or a wrong hash. */
export async function verifyPackFile(manifest: PackManifest, path: string, bytes: Uint8Array, sha256: Sha256 = webCryptoSha256): Promise<void> {
  const entry = manifest.files.find((f) => f.path === path);
  if (!entry) throw new PackManifestError('not_listed', path);
  if (bytes.byteLength !== entry.bytes) throw new PackManifestError('size_mismatch', path);
  if ((await sha256(bytes)) !== entry.sha256) throw new PackManifestError('hash_mismatch', path);
}
