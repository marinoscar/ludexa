import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ENGINE_DIR, ENGINE_VERSION as BUILT_VERSION, engineFiles } from '../engine-files.mjs';
import { CONTROLS, isScummvmKey, SCUMMVM_KEYS } from '../src/runtime/keys';
import { connectPlayer, ENGINE_PATH, parsePlayerMessage, PLAYER_URL } from '../src/runtime/player';
import { ENGINE_VERSION } from '../src/runtime/version';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the ScummVM engine files', () => {
  it('the view loads the version the build ships, from the path the build writes', () => {
    expect(ENGINE_VERSION).toBe(BUILT_VERSION);
    expect(ENGINE_PATH).toBe(`/${ENGINE_DIR}/`);
    expect(PLAYER_URL).toBe(`/${ENGINE_DIR}/player.html`);
  });

  it('ships the engine, its data, the player page and the licences, each matching SHA256SUMS', () => {
    const names = engineFiles().map((f) => f.name);
    for (const name of ['COPYING.txt', 'COPYRIGHT.txt', 'player.html', 'player.js', 'player.css', 'scummvm.ini', 'scummvm.js', 'scummvm.wasm', 'data/index.json', 'data/lure.dat', 'data/sky.cpt', 'data/queen.tbl', 'data/drascula.dat']) expect(names).toContain(name);
  });

  it('the engine reads its data from its own folder, and the data index lists exactly the shipped data', () => {
    const wasm = readFileSync(new URL('../engine/scummvm.wasm', import.meta.url));
    expect(wasm.includes(Buffer.from(`/${ENGINE_DIR}/data`))).toBe(true);
    const index = JSON.parse(read('../engine/data/index.json')) as Record<string, unknown>;
    const shipped = engineFiles().map((f) => f.name).filter((n) => n.startsWith('data/') && n.split('/').length === 2 && n !== 'data/index.json').map((n) => n.slice(5));
    expect(Object.keys(index).filter((k) => typeof index[k] === 'number').sort()).toEqual(shipped.sort());
  });

  it('the player page loads only its own files, asks for no MIDI device and takes no options from the address', () => {
    expect(read('../engine/player.html')).not.toMatch(/https?:\/\/|on[a-z]+=/);
    const js = read('../engine/player.js');
    expect(js).not.toMatch(/https?:\/\//);
    expect(js).not.toMatch(/\beval\(|new Function|location\.hash|requestMIDIAccess/);
    for (const arg of ['--config=', '--path=', '--auto-detect', 'savepath=']) expect(js).toContain(arg);
    const pre = read('../engine/build/pre.js');
    expect(pre).not.toMatch(/requestMIDIAccess|location/);
  });
});

describe('keys', () => {
  it('forwards only the engine’s keys', () => {
    expect(isScummvmKey('Escape')).toBe(true);
    expect(isScummvmKey('F12')).toBe(false);
    expect(isScummvmKey('KeyQ')).toBe(false);
    for (const key of Object.values(CONTROLS)) expect(SCUMMVM_KEYS).toContain(key);
  });
});

describe('the player page’s messages', () => {
  it('reads only well-formed messages', () => {
    expect(parsePlayerMessage({ type: 'ready' })).toEqual({ type: 'ready' });
    expect(parsePlayerMessage({ type: 'failed', reason: 'no_game_file' })).toEqual({ type: 'failed', reason: 'no_game_file' });
    const bytes = new ArrayBuffer(4);
    expect(parsePlayerMessage({ type: 'saves', saves: [{ name: 'lure.001', bytes }] })).toEqual({ type: 'saves', saves: [{ name: 'lure.001', bytes }] });
    expect(parsePlayerMessage({ type: 'saves', saves: [{ name: '../x', bytes }] })).toBeNull();
    expect(parsePlayerMessage({ type: 'saves', saves: [{ name: 'lure.001', bytes: 'x' }] })).toBeNull();
    expect(parsePlayerMessage({ type: 'eval', code: '1' })).toBeNull();
    expect(parsePlayerMessage('ready')).toBeNull();
  });

  it('sends the adventure once the player is ready, continues only from a save it sends, and reads only its frame’s messages', () => {
    const listeners: ((e: MessageEvent) => void)[] = [];
    const host = {
      location: { origin: 'https://ludexa.example.test' },
      addEventListener: (_: string, fn: EventListener) => listeners.push(fn as never),
      removeEventListener: (_: string, fn: EventListener) => listeners.splice(listeners.indexOf(fn as never), 1),
    } as unknown as Window;
    const posted: unknown[] = [];
    const contentWindow = { postMessage: (m: unknown) => posted.push(m) };
    const frame = { contentWindow } as unknown as HTMLIFrameElement;
    const handlers = { started: vi.fn(), saves: vi.fn(), quit: vi.fn(), failed: vi.fn() };
    const game = { files: [{ path: 'Disk1.vga', bytes: new Uint8Array([1, 2]) }], saves: [{ name: 'lure.001', bytes: new Uint8Array([9]) }], load: 'lure.001' };
    const conn = connectPlayer(frame, game, handlers, host);
    const deliver = (data: unknown, source: unknown = contentWindow, origin = 'https://ludexa.example.test') => listeners.forEach((fn) => fn({ data, source, origin } as MessageEvent));

    deliver({ type: 'ready' }, {}, 'https://ludexa.example.test');
    deliver({ type: 'ready' }, contentWindow, 'https://elsewhere.example.test');
    expect(posted).toEqual([]);
    deliver({ type: 'ready' });
    deliver({ type: 'ready' });
    expect(posted).toHaveLength(1);
    const start = posted[0] as { type: string; files: { path: string; bytes: ArrayBuffer }[]; saves: { name: string }[]; load?: string };
    expect(start.type).toBe('start');
    expect(start.files.map((f) => f.path)).toEqual(['Disk1.vga']);
    expect(new Uint8Array(start.files[0]!.bytes)).toEqual(new Uint8Array([1, 2]));
    expect(start.saves.map((s) => s.name)).toEqual(['lure.001']);
    expect(start.load).toBe('lure.001');

    deliver({ type: 'started' });
    deliver({ type: 'failed', reason: 'engine_error' });
    deliver({ type: 'quit' });
    expect(handlers.started).toHaveBeenCalledOnce();
    expect(handlers.failed).toHaveBeenCalledWith('engine_error');
    expect(handlers.quit).toHaveBeenCalledOnce();

    conn.menu();
    conn.click(2);
    conn.key('Escape', true);
    conn.requestSaves();
    expect(posted.slice(1)).toEqual([{ type: 'menu' }, { type: 'mouse', button: 2, down: true }, { type: 'mouse', button: 2, down: false }, { type: 'key', code: 'Escape', down: true }, { type: 'saves' }]);
    conn.dispose();
    expect(listeners).toHaveLength(0);

    // A save to continue from that is not among the saves sent is never asked for.
    const other: unknown[] = [];
    const frame2 = { contentWindow: { postMessage: (m: unknown) => other.push(m) } } as unknown as HTMLIFrameElement;
    const host2 = { ...host, addEventListener: (_: string, fn: EventListener) => listeners.push(fn as never) } as unknown as Window;
    connectPlayer(frame2, { ...game, load: 'lure.002' }, handlers, host2);
    listeners.forEach((fn) => fn({ data: { type: 'ready' }, source: frame2.contentWindow, origin: 'https://ludexa.example.test' } as MessageEvent));
    expect((other[0] as { load?: string }).load).toBeUndefined();
  });
});
