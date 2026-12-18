/**
 * Serves the legacy runtime's asset loads from a prepared pack (ADR §4).
 *
 * Upstream calls Phaser's loader (`load.atlasJSONHash`, `json`, `audio`,
 * `image`, `bitmapFont`) with relative URLs, which Phaser fetches over XHR.
 * The bridge replaces those five methods on one game's loader with functions
 * that put the already-decoded asset straight into that game's cache. The
 * loader's queue stays empty, so Phaser requests nothing; a path the pack does
 * not have is reported, never fetched.
 */
import type { PreparedPack } from './pack';

/** The slice of a Phaser 2 game the bridge touches (typed here; Phaser 2 ships no types). */
export interface BridgeGame {
  load: Record<string, unknown>;
  cache: {
    addTextureAtlas(key: string, url: string, data: unknown, atlasData: unknown, format: number): void;
    addJSON(key: string, url: string, data: unknown): void;
    addImage(key: string, url: string, data: unknown): void;
    addSound(key: string, url: string, data: unknown, webAudio: boolean, audioTag: boolean): void;
    addBitmapFont(key: string, url: string, data: unknown, atlasData: unknown, atlasType: string, xSpacing?: number, ySpacing?: number): void;
  };
  sound: { usingWebAudio: boolean; noAudio: boolean; decode(key: string): void };
}

/** Phaser.Loader.TEXTURE_ATLAS_JSON_HASH. */
export const TEXTURE_ATLAS_JSON_HASH = 1;

/** Audio is looked up by the upstream path, then with these extensions (the practice pack ships WAV). */
const AUDIO_FALLBACKS = ['.mp3', '.ogg', '.wav'];

/** The pack path for an audio URL (string or Phaser's array of alternatives). */
export function resolveAudio(pack: PreparedPack, urls: unknown): string | null {
  const list = Array.isArray(urls) ? urls : [urls];
  for (const url of list) {
    if (typeof url !== 'string' || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(url) || url.split('/').includes('..')) continue;
    if (pack.has(url)) return url;
    const base = url.replace(/\.[a-z0-9]+$/i, '');
    for (const ext of AUDIO_FALLBACKS) if (pack.has(base + ext)) return base + ext;
  }
  return null;
}

export function bridgeLoader(game: BridgeGame, pack: PreparedPack, onMissing: (path: string) => void): void {
  const { load, cache } = game;
  const url = (path: string) => `pack:${path}`;
  const report = (value: typeof load, path: unknown) => {
    onMissing(String(path));
    return value;
  };
  const need = <T>(path: string, value: T | undefined): value is T => {
    if (value === undefined) {
      onMissing(path);
      return false;
    }
    return true;
  };
  // A key is only ever a pack path: anything else (a URL, a climb) is reported, never resolved.
  const isKey = (path: unknown): path is string => typeof path === 'string' && !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(path) && !path.split('/').includes('..');

  load.atlasJSONHash = (key: string, textureURL: string, atlasURL: string) => {
    if (!isKey(textureURL) || !isKey(atlasURL)) return report(load, textureURL);
    const image = pack.image(textureURL);
    const data = pack.json(atlasURL);
    if (need(textureURL, image) && need(atlasURL, data)) cache.addTextureAtlas(key, url(textureURL), image, data, TEXTURE_ATLAS_JSON_HASH);
    return load;
  };
  load.json = (key: string, path: string) => {
    if (!isKey(path)) return report(load, path);
    const data = pack.json(path);
    if (need(path, data)) cache.addJSON(key, url(path), data);
    return load;
  };
  load.image = (key: string, path: string) => {
    if (!isKey(path)) return report(load, path);
    const image = pack.image(path);
    if (need(path, image)) cache.addImage(key, url(path), image);
    return load;
  };
  load.bitmapFont = (key: string, textureURL: string, atlasURL: string) => {
    if (!isKey(textureURL) || !isKey(atlasURL)) return report(load, textureURL);
    const image = pack.image(textureURL);
    const doc = pack.xml(atlasURL);
    if (need(textureURL, image) && need(atlasURL, doc)) cache.addBitmapFont(key, url(textureURL), image, doc, 'xml', 0, 0);
    return load;
  };
  load.audio = (key: string, urls: unknown) => {
    if (game.sound.noAudio) return load;
    const path = resolveAudio(pack, urls);
    if (path === null) {
      onMissing(String(Array.isArray(urls) ? urls[0] : urls));
      return load;
    }
    const data = pack.audio(path);
    if (data === undefined) return load;
    cache.addSound(key, url(path), data, true, false);
    if (game.sound.usingWebAudio) game.sound.decode(key);
    return load;
  };
}
