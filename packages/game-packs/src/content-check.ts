/**
 * Whether a file's bytes are what its extension says (#96, #160): a PNG header
 * and a size within 4096 × 4096, a WAV/Ogg/MP3 header, JSON that parses, a
 * text font. The pack importer and the pack builder share it, so a pack the
 * builder makes is one the importer accepts.
 */
const MAX_IMAGE_SIDE = 4096;

/** A reason the bytes are not what the extension says, or `null` when they are. */
export function contentProblem(path: string, b: Uint8Array): string | null {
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
