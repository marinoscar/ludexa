/**
 * A content pack prepared for the legacy runtime: every asset decoded once,
 * before the game starts, so the runtime never loads anything (ADR §4). Images
 * become decoded `<img>` elements from local `blob:` URLs, JSON is parsed, the
 * bitmap font's XML is parsed, audio stays an `ArrayBuffer` (Web Audio decodes
 * a copy). Paths are the upstream layout (`assets/gfx/kid.png`).
 *
 * Where the bytes come from is not this module's concern: the bundled practice
 * pack, or the owner's import read from device storage (#96).
 */

/** The bytes of a pack, by path. */
export interface PackSource {
  readonly id: string;
  readonly version: string;
  /** Every file path in the pack. */
  list(): readonly string[];
  read(path: string): Promise<Uint8Array>;
}

export interface PreparedPack {
  readonly id: string;
  readonly version: string;
  has(path: string): boolean;
  image(path: string): HTMLImageElement | undefined;
  json(path: string): unknown;
  xml(path: string): Document | undefined;
  /** A fresh copy each call: `decodeAudioData` detaches the buffer it is given. */
  audio(path: string): ArrayBuffer | undefined;
  /** Frees the image URLs. Idempotent. */
  dispose(): void;
}

export class PackPrepareError extends Error {
  constructor(
    readonly path: string,
    reason: string,
  ) {
    super(`${path}: ${reason}`);
    this.name = 'PackPrepareError';
  }
}

/** What preparing needs from the page (injected so it can be tested). */
export interface PackPrepareEnv {
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
  readonly decodeImage: (url: string) => Promise<HTMLImageElement>;
  readonly parseXml: (text: string) => Document;
}

export const browserPrepareEnv = (): PackPrepareEnv => ({
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
  decodeImage: async (url) => {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  },
  parseXml: (text) => new DOMParser().parseFromString(text, 'application/xml'),
});

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', gif: 'image/gif' };
const extension = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();

export async function preparePack(source: PackSource, env: PackPrepareEnv = browserPrepareEnv()): Promise<PreparedPack> {
  const images = new Map<string, HTMLImageElement>();
  const json = new Map<string, unknown>();
  const xml = new Map<string, Document>();
  const audio = new Map<string, ArrayBuffer>();
  const urls: string[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const url of urls) env.revokeObjectURL(url);
    urls.length = 0;
  };

  try {
    for (const path of source.list()) {
      const ext = extension(path);
      const bytes = await source.read(path);
      if (ext in IMAGE_TYPES) {
        const copy = new Uint8Array(bytes);
        const url = env.createObjectURL(new Blob([copy.buffer], { type: IMAGE_TYPES[ext] }));
        urls.push(url);
        try {
          images.set(path, await env.decodeImage(url));
        } catch {
          throw new PackPrepareError(path, 'the image could not be decoded');
        }
      } else if (ext === 'json') {
        try {
          json.set(path, JSON.parse(decoder.decode(bytes)));
        } catch {
          throw new PackPrepareError(path, 'not valid JSON');
        }
      } else if (ext === 'fnt') {
        const doc = env.parseXml(decoder.decode(bytes));
        if (doc.getElementsByTagName('parsererror').length > 0) throw new PackPrepareError(path, 'not a valid bitmap font');
        xml.set(path, doc);
      } else if (ext === 'mp3' || ext === 'ogg' || ext === 'wav') {
        audio.set(path, new Uint8Array(bytes).buffer);
      }
    }
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    id: source.id,
    version: source.version,
    has: (path) => images.has(path) || json.has(path) || xml.has(path) || audio.has(path),
    image: (path) => images.get(path),
    json: (path) => json.get(path),
    xml: (path) => xml.get(path),
    audio: (path) => audio.get(path)?.slice(0),
    dispose,
  };
}
