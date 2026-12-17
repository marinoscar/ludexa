// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { PackPrepareError, preparePack, type PackPrepareEnv, type PackSource } from '../src/runtime/pack';

const enc = new TextEncoder();

function source(files: Record<string, string | Uint8Array>): PackSource {
  return {
    id: 'fixture',
    version: '1',
    list: () => Object.keys(files),
    read: async (path) => {
      const v = files[path];
      if (v === undefined) throw new Error('missing');
      return typeof v === 'string' ? enc.encode(v) : v;
    },
  };
}

function env(): PackPrepareEnv & { revoked: string[] } {
  let n = 0;
  const revoked: string[] = [];
  return {
    revoked,
    createObjectURL: () => `blob:test/${++n}`,
    revokeObjectURL: (url) => revoked.push(url),
    decodeImage: async (url) => Object.assign(document.createElement('img'), { src: url }),
    parseXml: (text) => new DOMParser().parseFromString(text, 'application/xml'),
  };
}

describe('preparePack', () => {
  it('decodes images, JSON, fonts and audio once', async () => {
    const e = env();
    const p = await preparePack(
      source({
        'assets/gfx/a.png': new Uint8Array([137, 80, 78, 71]),
        'assets/gfx/a.json': '{"frames":{}}',
        'assets/font/f.fnt': '<font><info face="f"/></font>',
        'assets/sfx/s.wav': new Uint8Array([1, 2, 3]),
        'README.txt': 'ignored',
      }),
      e,
    );
    expect(p.image('assets/gfx/a.png')?.src).toBe('blob:test/1');
    expect(p.json('assets/gfx/a.json')).toEqual({ frames: {} });
    expect(p.xml('assets/font/f.fnt')?.documentElement.nodeName).toBe('font');
    expect(p.has('README.txt')).toBe(false);
    const a1 = p.audio('assets/sfx/s.wav')!;
    const a2 = p.audio('assets/sfx/s.wav')!;
    expect(a1).not.toBe(a2);
    expect([...new Uint8Array(a1)]).toEqual([1, 2, 3]);
    p.dispose();
    p.dispose();
    expect(e.revoked).toEqual(['blob:test/1']);
  });

  it('rejects invalid JSON and fonts and frees what it made', async () => {
    const e = env();
    await expect(preparePack(source({ 'assets/gfx/a.png': new Uint8Array([1]), 'assets/x.json': '{' }), e)).rejects.toThrow(PackPrepareError);
    expect(e.revoked).toEqual(['blob:test/1']);
    await expect(preparePack(source({ 'assets/f.fnt': '<font' }), env())).rejects.toThrow('not a valid bitmap font');
  });

  it('rejects an image that does not decode', async () => {
    const e = { ...env(), decodeImage: vi.fn(async () => Promise.reject(new Error('bad'))) };
    await expect(preparePack(source({ 'assets/gfx/a.png': new Uint8Array([1]) }), e)).rejects.toThrow('could not be decoded');
  });

  it('rejects text that is not UTF-8', async () => {
    await expect(preparePack(source({ 'assets/x.json': new Uint8Array([0xff, 0xfe]) }), env())).rejects.toThrow('not valid JSON');
  });
});
