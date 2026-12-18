/**
 * Builds ZIP archives for the import tests (#96), including deliberately
 * hostile ones: a name with `..`, a symbolic link, a lying size, an encrypted
 * flag, a ZIP64 marker. Test-only; content is the cleared fixture pack or
 * bytes made here.
 */
import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from '../src/content/zip';

export interface ZipItem {
  name: string;
  data: Uint8Array;
  method?: 0 | 8;
  /** Overrides for hostile archives. */
  declaredSize?: number;
  flags?: number;
  externalAttrs?: number;
  crc?: number;
  zip64?: boolean;
}

export function buildZip(items: readonly ZipItem[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.name, 'utf8');
    const method = item.method ?? 8;
    const body = method === 8 ? deflateRawSync(item.data) : Buffer.from(item.data);
    const crc = item.crc ?? crc32(item.data);
    const size = item.declaredSize ?? item.data.byteLength;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(item.flags ?? 0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(item.zip64 ? 0xffffffff : body.byteLength, 18);
    local.writeUInt32LE(item.zip64 ? 0xffffffff : size, 22);
    local.writeUInt16LE(name.byteLength, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(item.flags ?? 0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(item.zip64 ? 0xffffffff : body.byteLength, 20);
    central.writeUInt32LE(item.zip64 ? 0xffffffff : size, 24);
    central.writeUInt16LE(name.byteLength, 28);
    central.writeUInt32LE(item.externalAttrs ?? (0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.byteLength + name.byteLength + body.byteLength;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(cd.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const PACK = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'pack-original');

export interface FixtureManifest {
  format: string;
  contentPackId: string;
  contentVersion: string;
  title: string;
  kind: string;
  license?: string;
  notice?: string;
  levels: { number: number; name: string }[];
  files: { path: string; bytes: number; sha256: string }[];
}

/** The cleared fixture pack re-labelled as a personal import (no restricted byte anywhere). */
export function personalFixture(): { manifest: FixtureManifest; files: Map<string, Uint8Array> } {
  const practice = JSON.parse(readFileSync(join(PACK, 'pack.json'), 'utf8')) as FixtureManifest;
  const files = new Map(practice.files.map((f) => [f.path, new Uint8Array(readFileSync(join(PACK, f.path)))]));
  return { manifest: { ...practice, contentPackId: 'fixture-personal', contentVersion: '1.0.0', title: 'Fixture personal pack', kind: 'personal' }, files };
}

export const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** An archive of a manifest and files, optionally wrapped in a folder. */
export function packZip(manifest: FixtureManifest, files: ReadonlyMap<string, Uint8Array>, options: { folder?: string; extra?: ZipItem[] } = {}): Uint8Array {
  const prefix = options.folder ? `${options.folder}/` : '';
  return buildZip([
    { name: `${prefix}pack.json`, data: new TextEncoder().encode(JSON.stringify(manifest)) },
    ...[...files].map(([path, data]) => ({ name: `${prefix}${path}`, data, method: path.endsWith('.png') ? (0 as const) : (8 as const) })),
    ...(options.extra ?? []),
  ]);
}
