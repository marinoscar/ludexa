import { describe, expect, it, vi } from 'vitest';
import { bridgeLoader, resolveAudio, TEXTURE_ATLAS_JSON_HASH, type BridgeGame } from '../src/runtime/loader-bridge';
import type { PreparedPack } from '../src/runtime/pack';

const img = { tag: 'img' } as unknown as HTMLImageElement;
const doc = { tag: 'xml' } as unknown as Document;

function pack(files: Record<string, 'image' | 'json' | 'xml' | 'audio'>): PreparedPack {
  const kind = (path: string) => files[path];
  return {
    id: 'fixture',
    version: '1',
    has: (path) => path in files,
    image: (path) => (kind(path) === 'image' ? img : undefined),
    json: (path) => (kind(path) === 'json' ? { path } : undefined),
    xml: (path) => (kind(path) === 'xml' ? doc : undefined),
    audio: (path) => (kind(path) === 'audio' ? new ArrayBuffer(4) : undefined),
    dispose: () => {},
  };
}

function game(noAudio = false) {
  const cache = {
    addTextureAtlas: vi.fn(),
    addJSON: vi.fn(),
    addImage: vi.fn(),
    addSound: vi.fn(),
    addBitmapFont: vi.fn(),
  };
  const sound = { usingWebAudio: true, noAudio, decode: vi.fn() };
  const original = vi.fn();
  const load: Record<string, unknown> = {
    atlasJSONHash: original,
    json: original,
    image: original,
    audio: original,
    bitmapFont: original,
  };
  const g: BridgeGame = { load, cache, sound };
  return { g, cache, sound, original, load };
}

type LoadFn = (...args: unknown[]) => unknown;

describe('loader bridge', () => {
  it('puts every kind of asset straight into the cache and never calls Phaser’s loader', () => {
    const { g, cache, sound, original, load } = game();
    const p = pack({
      'assets/gfx/kid.png': 'image',
      'assets/gfx/kid.json': 'json',
      'assets/levels/level1.json': 'json',
      'assets/gfx/title.png': 'image',
      'assets/font/prince_0.png': 'image',
      'assets/font/prince.fnt': 'xml',
      'assets/sfx/step.wav': 'audio',
    });
    const missing = vi.fn();
    bridgeLoader(g, p, missing);
    (load.atlasJSONHash as LoadFn)('kid', 'assets/gfx/kid.png', 'assets/gfx/kid.json');
    (load.json as LoadFn)('level1', 'assets/levels/level1.json');
    (load.image as LoadFn)('title', 'assets/gfx/title.png');
    (load.bitmapFont as LoadFn)('font', 'assets/font/prince_0.png', 'assets/font/prince.fnt');
    (load.audio as LoadFn)('step', 'assets/sfx/step.mp3');

    expect(cache.addTextureAtlas).toHaveBeenCalledWith('kid', 'pack:assets/gfx/kid.png', img, { path: 'assets/gfx/kid.json' }, TEXTURE_ATLAS_JSON_HASH);
    expect(cache.addJSON).toHaveBeenCalledWith('level1', 'pack:assets/levels/level1.json', { path: 'assets/levels/level1.json' });
    expect(cache.addImage).toHaveBeenCalledWith('title', 'pack:assets/gfx/title.png', img);
    expect(cache.addBitmapFont).toHaveBeenCalledWith('font', 'pack:assets/font/prince_0.png', img, doc, 'xml', 0, 0);
    expect(cache.addSound).toHaveBeenCalledWith('step', 'pack:assets/sfx/step.wav', expect.any(ArrayBuffer), true, false);
    expect(sound.decode).toHaveBeenCalledWith('step');
    expect(original).not.toHaveBeenCalled();
    expect(missing).not.toHaveBeenCalled();
  });

  it('reports a missing path instead of fetching it', () => {
    const { g, cache, original, load } = game();
    const missing = vi.fn();
    bridgeLoader(g, pack({}), missing);
    (load.json as LoadFn)('level9', 'assets/levels/level9.json');
    (load.audio as LoadFn)('x', ['assets/sfx/x.mp3']);
    (load.atlasJSONHash as LoadFn)('kid', 'assets/gfx/kid.png', 'assets/gfx/kid.json');
    expect(missing.mock.calls.map((c) => c[0])).toEqual(['assets/levels/level9.json', 'assets/sfx/x.mp3', 'assets/gfx/kid.png']);
    expect(cache.addJSON).not.toHaveBeenCalled();
    expect(original).not.toHaveBeenCalled();
  });

  it('skips audio when the device has none', () => {
    const { g, cache, load } = game(true);
    const missing = vi.fn();
    bridgeLoader(g, pack({ 'assets/sfx/a.mp3': 'audio' }), missing);
    (load.audio as LoadFn)('a', 'assets/sfx/a.mp3');
    expect(cache.addSound).not.toHaveBeenCalled();
    expect(missing).not.toHaveBeenCalled();
  });

  it('resolves audio by path, then by another extension', () => {
    const p = pack({ 'assets/sfx/a.mp3': 'audio', 'assets/sfx/b.ogg': 'audio' });
    expect(resolveAudio(p, 'assets/sfx/a.mp3')).toBe('assets/sfx/a.mp3');
    expect(resolveAudio(p, ['assets/sfx/b.mp3'])).toBe('assets/sfx/b.ogg');
    expect(resolveAudio(p, 'assets/sfx/c.mp3')).toBeNull();
    expect(resolveAudio(p, [42])).toBeNull();
  });
});

describe('loader bridge keys', () => {
  it('reports a remote or climbing URL instead of looking it up', () => {
    const { g, cache, load } = game();
    const p = pack({ 'assets/levels/level1.json': 'json' });
    const has = vi.spyOn(p, 'json');
    const missing = vi.fn();
    bridgeLoader(g, p, missing);
    (load.json as LoadFn)('a', 'https://cdn.example.test/level1.json');
    (load.json as LoadFn)('b', '../assets/levels/level1.json');
    (load.image as LoadFn)('c', '//cdn.example.test/a.png');
    (load.audio as LoadFn)('d', ['https://cdn.example.test/a.mp3']);
    expect(missing.mock.calls.map((c) => c[0])).toEqual([
      'https://cdn.example.test/level1.json',
      '../assets/levels/level1.json',
      '//cdn.example.test/a.png',
      'https://cdn.example.test/a.mp3',
    ]);
    expect(has).not.toHaveBeenCalled();
    expect(cache.addJSON).not.toHaveBeenCalled();
  });
});
