/**
 * A plain ZIP writer (#145, moved here by #160): text deflated, media stored
 * (already compressed), no ZIP64, no flags but UTF-8 names, fixed timestamps,
 * so the same files always make the same bytes. Deflate is passed in: Node's
 * `zlib.deflateRawSync` in the CLI and on the server (`@ludexa/game-packs/node`).
 */
import { crc32 } from './zip-read.js';

export type DeflateRaw = (data: Uint8Array) => Uint8Array;

export interface ZipItem {
  readonly path: string;
  readonly data: Uint8Array;
}

const TEXT = /\.(json|fnt)$/i;

export function writeZip(items: readonly ZipItem[], deflateRaw: DeflateRaw): Uint8Array {
  const parts: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  const encoder = new TextEncoder();
  let offset = 0;
  for (const { path, data } of items) {
    const name = encoder.encode(path);
    const deflate = TEXT.test(path);
    const body = deflate ? deflateRaw(data) : data;
    const method = deflate ? 8 : 0;
    const crc = crc32(data);
    const local = new Uint8Array(30);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true);
    l.setUint16(8, method, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, body.byteLength, true);
    l.setUint32(22, data.byteLength, true);
    l.setUint16(26, name.byteLength, true);
    const central = new Uint8Array(46);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 0x031e, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, method, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.byteLength, true);
    c.setUint32(24, data.byteLength, true);
    c.setUint16(28, name.byteLength, true);
    c.setUint32(38, (0o100644 << 16) >>> 0, true);
    c.setUint32(42, offset, true);
    parts.push(local, name, body);
    centrals.push(central, name);
    offset += local.byteLength + name.byteLength + body.byteLength;
  }
  const directorySize = centrals.reduce((n, b) => n + b.byteLength, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, items.length, true);
  e.setUint16(10, items.length, true);
  e.setUint32(12, directorySize, true);
  e.setUint32(16, offset, true);
  return concat([...parts, ...centrals, end]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
