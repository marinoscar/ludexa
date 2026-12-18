/**
 * Validating the owner's game files (#96, spec §3, §9, OFF-04, SEC-01). A pack
 * archive is data only: a `.zip` with `pack.json` (format `ludexa-retro-pack/1`,
 * `kind: "personal"`) and the files it lists under `assets/`. Nothing in it is
 * ever run, shown as a page or sent anywhere. Refused, with a closed code:
 *
 * - anything that is not a strict ZIP (`zip.ts`: traversal, links, ZIP64,
 *   encryption, bombs);
 * - a file the manifest does not list, a script or a page (`script`), or a
 *   listed or required file that is missing;
 * - a size or SHA-256 that does not match the manifest;
 * - a file whose bytes are not what its extension says (PNG header and size
 *   within 4096 × 4096, a WAV/Ogg/MP3 header, JSON that parses, a text font).
 *
 * One folder wrapping everything (a zipped folder) is unwrapped, and the
 * leftovers some systems add (`__MACOSX/`, `.DS_Store`) are skipped, never stored.
 */
import { isSafePackPath, PACK_LIMITS, PackManifestError, parsePackManifest, webCryptoSha256, type PackManifest, type Sha256 } from './manifest';
import { levelMapPath, provides, REQUIRED_ASSETS } from './required-assets';
import { listZip, readZipEntry, ZipError, type ZipEntry, type ZipLimits } from './zip';

export type PackImportErrorCode =
  | 'not_a_zip'
  | 'unsupported'
  | 'encrypted'
  | 'unsafe_path'
  | 'too_many_files'
  | 'too_large'
  | 'bomb'
  | 'corrupt'
  | 'no_manifest'
  | 'bad_manifest'
  | 'not_personal'
  | 'script'
  | 'unexpected_file'
  | 'missing_file'
  | 'size_mismatch'
  | 'hash_mismatch'
  | 'bad_content'
  | 'quota'
  | 'storage';

export class PackImportError extends Error {
  constructor(
    readonly code: PackImportErrorCode,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'PackImportError';
  }
}

/** What the player reads for each refusal: plain words, never a file's content. */
export const IMPORT_ERROR_TEXT: Readonly<Record<PackImportErrorCode, string>> = {
  not_a_zip: 'That file isn’t a .zip archive.',
  unsupported: 'That archive uses a ZIP feature this game doesn’t read (ZIP64, split archives or an unusual compression). Make the .zip again with standard settings.',
  encrypted: 'That archive is password-protected. Make it again without a password.',
  unsafe_path: 'That archive has a file path that could write outside its folder, or a link. Nothing was imported.',
  too_many_files: 'That archive has too many files to be a game pack.',
  too_large: 'That archive is too large to be a game pack.',
  bomb: 'That archive expands far more than a game pack could. Nothing was imported.',
  corrupt: 'That archive is damaged. Make the .zip again.',
  no_manifest: 'That archive has no pack.json. See “Pack format” in the game’s README.',
  bad_manifest: 'The pack.json in that archive isn’t a valid pack description.',
  not_personal: 'That pack.json doesn’t describe your own game files (its kind must be "personal").',
  script: 'That archive holds a script or a web page. Game packs hold only images, sounds and data.',
  unexpected_file: 'That archive holds a file its pack.json doesn’t list.',
  missing_file: 'That archive is missing a file the game needs.',
  size_mismatch: 'A file in that archive isn’t the size its pack.json says.',
  hash_mismatch: 'A file in that archive doesn’t match its pack.json (wrong checksum).',
  bad_content: 'A file in that archive isn’t the kind of file its name says.',
  quota: 'There isn’t enough storage space on this device. Free some space and try again.',
  storage: 'This device’s storage didn’t accept the files. Your previous game files, if any, are unchanged.',
};

/** Pack limits applied to the archive itself. */
export const ARCHIVE_LIMITS: ZipLimits = {
  maxArchiveBytes: PACK_LIMITS.totalBytes + 16 * 1024 * 1024,
  maxEntries: PACK_LIMITS.files + 64,
  maxEntryBytes: PACK_LIMITS.fileBytes,
  maxTotalBytes: PACK_LIMITS.totalBytes + 1024 * 1024,
  maxRatio: 200,
};
const MANIFEST_MAX_BYTES = 1024 * 1024;
const MAX_IMAGE_SIDE = 4096;
const SCRIPT_EXTENSIONS = /\.(?:m?js|cjs|ts|html?|xhtml|svg|wasm|php|py|sh|bat|cmd|exe|dll|so|apk|jar)$/i;

export interface ValidatedPack {
  readonly manifest: PackManifest;
  /** Every listed file's bytes, by manifest path. */
  readonly files: ReadonlyMap<string, Uint8Array>;
}

const skipped = (name: string) => name.startsWith('__MACOSX/') || name.split('/').pop()!.startsWith('._') || name.endsWith('/.DS_Store') || name === '.DS_Store';

/** The archive's root: '' or the one folder that wraps everything. */
function rootOf(names: readonly string[]): string {
  if (names.includes('pack.json')) return '';
  const tops = new Set(names.map((n) => n.split('/')[0]));
  if (tops.size !== 1) return '';
  const top = [...tops][0]!;
  return names.every((n) => n.startsWith(`${top}/`)) ? `${top}/` : '';
}

function contentProblem(path: string, b: Uint8Array): string | null {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (start: number, text: string) => text.split('').every((ch, i) => b[start + i] === ch.charCodeAt(0));
  switch (ext) {
    case 'png': {
      if (b.byteLength < 33 || !(b[0] === 0x89 && ascii(1, 'PNG\r\n\x1a\n') && ascii(12, 'IHDR'))) return 'not a PNG';
      const w = view.getUint32(16);
      const h = view.getUint32(20);
      if (w === 0 || h === 0 || w > MAX_IMAGE_SIDE || h > MAX_IMAGE_SIDE) return 'image too large';
      return null;
    }
    case 'wav':
      return b.byteLength >= 12 && ascii(0, 'RIFF') && ascii(8, 'WAVE') ? null : 'not a WAV';
    case 'ogg':
      return b.byteLength >= 4 && ascii(0, 'OggS') ? null : 'not an Ogg';
    case 'mp3':
      return b.byteLength >= 3 && (ascii(0, 'ID3') || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) ? null : 'not an MP3';
    case 'json':
    case 'fnt': {
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(b);
      } catch {
        return 'not UTF-8 text';
      }
      if (text.includes('\u0000')) return 'not text';
      if (ext === 'fnt') return /<script|<!doctype|<html/i.test(text) ? 'markup' : null;
      try {
        JSON.parse(text);
        return null;
      } catch {
        return 'not JSON';
      }
    }
    default:
      return 'extension';
  }
}

export interface ValidateOptions {
  readonly sha256?: Sha256;
  /** Progress, 0–1, as files are checked. */
  readonly onProgress?: (done: number) => void;
}

/** Checks an archive and returns its manifest and files; throws `PackImportError`. */
export async function validatePackArchive(archive: Uint8Array, options: ValidateOptions = {}): Promise<ValidatedPack> {
  const sha256 = options.sha256 ?? webCryptoSha256;
  try {
    const all = listZip(archive, ARCHIVE_LIMITS).filter((e) => !e.directory && !skipped(e.name));
    const root = rootOf(all.map((e) => e.name));
    const byPath = new Map<string, ZipEntry>(all.map((e) => [e.name.slice(root.length), e]));
    for (const path of byPath.keys()) if (SCRIPT_EXTENSIONS.test(path)) throw new PackImportError('script', path);
    const manifestEntry = byPath.get('pack.json');
    if (!manifestEntry) throw new PackImportError('no_manifest', 'pack.json');
    if (manifestEntry.size > MANIFEST_MAX_BYTES) throw new PackImportError('bad_manifest', 'too large');
    let manifest: PackManifest;
    try {
      manifest = parsePackManifest(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readZipEntry(archive, manifestEntry))));
    } catch (error) {
      if (error instanceof ZipError) throw error;
      throw new PackImportError('bad_manifest', error instanceof PackManifestError ? error.code : 'not JSON');
    }
    if (manifest.kind !== 'personal') throw new PackImportError('not_personal', manifest.kind);

    const listed = new Set(manifest.files.map((f) => f.path));
    for (const path of byPath.keys()) if (path !== 'pack.json' && !listed.has(path)) throw new PackImportError(isSafePackPath(path) ? 'unexpected_file' : 'unsafe_path', path);
    const needed = [...REQUIRED_ASSETS, ...manifest.levels.map((l) => levelMapPath(l.number))];
    for (const path of needed) if (!provides(listed, path)) throw new PackImportError('missing_file', path);
    for (const f of manifest.files) if (!byPath.has(f.path)) throw new PackImportError('missing_file', f.path);

    const files = new Map<string, Uint8Array>();
    let done = 0;
    for (const f of manifest.files) {
      const entry = byPath.get(f.path)!;
      if (entry.size !== f.bytes) throw new PackImportError('size_mismatch', f.path);
      const bytes = await readZipEntry(archive, entry);
      if ((await sha256(bytes)) !== f.sha256) throw new PackImportError('hash_mismatch', f.path);
      const problem = contentProblem(f.path, bytes);
      if (problem) throw new PackImportError('bad_content', `${f.path}: ${problem}`);
      files.set(f.path, bytes);
      done += 1;
      options.onProgress?.(done / manifest.files.length);
    }
    return { manifest, files };
  } catch (error) {
    if (error instanceof PackImportError) throw error;
    if (error instanceof ZipError) throw new PackImportError(error.code, error.detail);
    throw new PackImportError('corrupt', error instanceof Error ? error.message : String(error));
  }
}
