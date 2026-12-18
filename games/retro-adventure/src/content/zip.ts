/**
 * A small, strict ZIP reader for the owner's game files (#96). It reads only
 * what a pack needs and refuses the rest, before a byte is inflated:
 *
 * - one archive in memory, at most `maxArchiveBytes`; no ZIP64, no spanning,
 *   no encryption, no compression other than stored (0) and deflate (8);
 * - names are plain relative paths: no absolute path, drive letter, backslash,
 *   `.`/`..` segment, NUL or control character, and no symbolic link;
 * - every entry's declared size counts against `maxTotalBytes` before any
 *   inflation, an entry's inflated output is cut off at its declared size, and
 *   a compression ratio above `maxRatio` is refused (decompression bombs).
 *
 * Inflation uses the platform's `DecompressionStream('deflate-raw')` (browsers,
 * the Android WebView and Node), so no code from an archive ever runs.
 */

export type ZipErrorCode = 'not_a_zip' | 'unsupported' | 'encrypted' | 'unsafe_path' | 'too_many_files' | 'too_large' | 'bomb' | 'corrupt';

export class ZipError extends Error {
  constructor(
    readonly code: ZipErrorCode,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'ZipError';
  }
}

export interface ZipLimits {
  readonly maxArchiveBytes: number;
  readonly maxEntries: number;
  readonly maxEntryBytes: number;
  readonly maxTotalBytes: number;
  /** Inflated size over compressed size, for entries larger than 64 KiB. */
  readonly maxRatio: number;
}

export interface ZipEntry {
  readonly name: string;
  readonly method: 0 | 8;
  readonly compressedSize: number;
  readonly size: number;
  readonly crc32: number;
  readonly directory: boolean;
  /** Offset of the local header. */
  readonly offset: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** True when `name` is a plain relative path an archive may hold. */
export function isPlainZipName(name: string): boolean {
  if (name.length === 0 || name.length > 512) return false;
  if (/[\u0000-\u001f\u007f\\:]/.test(name)) return false;
  if (name.startsWith('/')) return false;
  const parts = name.replace(/\/$/, '').split('/');
  return parts.every((p) => p.length > 0 && p !== '.' && p !== '..');
}

function findEocd(view: DataView): number {
  // The end record is 22 bytes plus a comment of at most 65535 bytes.
  const min = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= min; i -= 1) if (view.getUint32(i, true) === EOCD) return i;
  return -1;
}

/** The archive's entries, checked; throws `ZipError`. */
export function listZip(bytes: Uint8Array, limits: ZipLimits): ZipEntry[] {
  if (bytes.byteLength > limits.maxArchiveBytes) throw new ZipError('too_large', 'archive');
  if (bytes.byteLength < 22) throw new ZipError('not_a_zip', 'too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  if (eocd < 0) throw new ZipError('not_a_zip', 'no end record');
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0 || view.getUint16(eocd + 8, true) !== count) throw new ZipError('unsupported', 'spanned archive');
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('unsupported', 'zip64');
  if (count > limits.maxEntries) throw new ZipError('too_many_files', String(count));
  if (cdOffset + cdSize > eocd) throw new ZipError('corrupt', 'central directory');

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let total = 0;
  let p = cdOffset;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > cdOffset + cdSize || view.getUint32(p, true) !== CENTRAL) throw new ZipError('corrupt', `entry ${i}`);
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc32 = view.getUint32(p + 16, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const external = view.getUint32(p + 38, true);
    const offset = view.getUint32(p + 42, true);
    const nameEnd = p + 46 + nameLength;
    if (nameEnd > cdOffset + cdSize) throw new ZipError('corrupt', `entry ${i} name`);
    let name: string;
    try {
      name = decoder.decode(bytes.subarray(p + 46, nameEnd));
    } catch {
      throw new ZipError('unsafe_path', `entry ${i}: not UTF-8`);
    }
    p = nameEnd + extraLength + commentLength;
    if (flags & 0x1 || flags & 0x40) throw new ZipError('encrypted', name);
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new ZipError('unsupported', `zip64: ${name}`);
    if (!isPlainZipName(name)) throw new ZipError('unsafe_path', name);
    // A Unix symbolic link (mode S_IFLNK in the upper 16 bits) is refused, whatever its name.
    if (((external >>> 16) & 0o170000) === 0o120000) throw new ZipError('unsafe_path', `link: ${name}`);
    if (names.has(name)) throw new ZipError('corrupt', `duplicate ${name}`);
    names.add(name);
    const directory = name.endsWith('/');
    if (method !== 0 && method !== 8) throw new ZipError('unsupported', `method ${method}: ${name}`);
    if (size > limits.maxEntryBytes) throw new ZipError('too_large', name);
    total += size;
    if (total > limits.maxTotalBytes) throw new ZipError('too_large', 'contents');
    if (method === 0 && size !== compressedSize) throw new ZipError('corrupt', name);
    if (size > 65536 && size > compressedSize * limits.maxRatio) throw new ZipError('bomb', name);
    if (offset + 30 > bytes.byteLength) throw new ZipError('corrupt', name);
    entries.push({ name, method: method as 0 | 8, compressedSize, size, crc32, directory, offset });
  }
  return entries;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Inflates raw deflate data, never past `limit` bytes. */
async function inflate(data: Uint8Array, limit: number, name: string): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const out = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > limit) throw new ZipError('bomb', name);
      out.set(value, length);
      length += value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof ZipError) throw error;
    throw new ZipError('corrupt', name);
  }
  return out.subarray(0, length);
}

/** One entry's bytes, exactly its declared size, with its CRC checked. */
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.offset, true) !== LOCAL) throw new ZipError('corrupt', entry.name);
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.byteLength) throw new ZipError('corrupt', entry.name);
  const raw = bytes.subarray(start, end);
  const data = entry.method === 0 ? raw.slice() : await inflate(raw, entry.size, entry.name);
  if (data.byteLength !== entry.size) throw new ZipError('corrupt', `size: ${entry.name}`);
  if (crc32(data) !== entry.crc32) throw new ZipError('corrupt', `crc: ${entry.name}`);
  return data;
}
