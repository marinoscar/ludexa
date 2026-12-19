import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ENGINE_DIR, ENGINE_VERSION as BUILT_VERSION, engineFiles } from '../engine-files.mjs';
import { CONTROLS, DOOM_KEYS, isDoomKey, padKeys, stickKeys } from '../src/runtime/keys';
import { connectPlayer, ENGINE_PATH, iwadName, parsePlayerMessage, PLAYER_URL } from '../src/runtime/player';
import { ENGINE_VERSION } from '../src/runtime/version';

describe('the DOOM engine files', () => {
  it('the view loads the version the build ships, from the path the build writes', () => {
    expect(ENGINE_VERSION).toBe(BUILT_VERSION);
    expect(ENGINE_PATH).toBe(`/${ENGINE_DIR}/`);
    expect(PLAYER_URL).toBe(`/${ENGINE_DIR}/player.html`);
  });

  it('ships the engine, the player page, its settings and the licence, each matching SHA256SUMS', () => {
    const names = engineFiles().map((f) => f.name).sort();
    expect(names).toEqual(['COPYING.md', 'default.cfg', 'extra.cfg', 'player.css', 'player.html', 'player.js', 'websockets-doom.js', 'websockets-doom.wasm'].sort());
  });

  it('the player page loads only its own files, and starts the engine with no music and its own settings', () => {
    const html = readFileSync(new URL('../engine/player.html', import.meta.url), 'utf8');
    expect(html).not.toMatch(/https?:\/\//);
    const js = readFileSync(new URL('../engine/player.js', import.meta.url), 'utf8');
    expect(js).not.toMatch(/https?:\/\//);
    expect(js).not.toMatch(/\beval\(|new Function/);
    for (const arg of ['-nomusic', '-config', '-extraconfig', '-savedir']) expect(js).toContain(arg);
  });
});

describe('keys', () => {
  it('forwards only the engine’s keys', () => {
    expect(isDoomKey('ArrowUp')).toBe(true);
    expect(isDoomKey('F12')).toBe(false);
    expect(isDoomKey('MetaLeft')).toBe(false);
    for (const key of Object.values(CONTROLS)) expect(DOOM_KEYS).toContain(key);
  });

  it('a gamepad holds the keys of its pressed buttons and its stick, past the dead zone', () => {
    const button = (pressed: boolean) => ({ pressed, touched: pressed, value: pressed ? 1 : 0 });
    const buttons = Array.from({ length: 16 }, (_, i) => button(i === 0 || i === 12));
    expect([...padKeys({ buttons, axes: [0.9, 0.1] })].sort()).toEqual(['ArrowRight', 'ArrowUp', 'ControlLeft', 'Enter'].sort());
    expect(stickKeys(0.3, -0.3)).toEqual([]);
    expect(stickKeys(-1, 1)).toEqual(['ArrowLeft', 'ArrowDown']);
    expect(padKeys(null).size).toBe(0);
  });
});

describe('the player page’s messages', () => {
  it('reads only well-formed messages', () => {
    expect(parsePlayerMessage({ type: 'ready' })).toEqual({ type: 'ready' });
    expect(parsePlayerMessage({ type: 'failed', reason: 'no_game_file' })).toEqual({ type: 'failed', reason: 'no_game_file' });
    const bytes = new ArrayBuffer(4);
    expect(parsePlayerMessage({ type: 'saves', saves: [{ name: 'doomsav0.dsg', bytes }] })).toEqual({ type: 'saves', saves: [{ name: 'doomsav0.dsg', bytes }] });
    expect(parsePlayerMessage({ type: 'saves', saves: [{ name: '../x', bytes }] })).toBeNull();
    expect(parsePlayerMessage({ type: 'saves', saves: [{ name: 'doomsav0.dsg', bytes: 'x' }] })).toBeNull();
    expect(parsePlayerMessage({ type: 'eval', code: '1' })).toBeNull();
    expect(parsePlayerMessage('ready')).toBeNull();
  });

  it('names the game file as the engine knows it', () => {
    expect(iwadName('games/Freedoom1.WAD')).toBe('freedoom1.wad');
    expect(iwadName('doom2.wad')).toBe('doom2.wad');
    expect(iwadName('a/b c.wad')).toBeNull();
    expect(iwadName('readme.txt')).toBeNull();
  });

  it('sends the game once the player is ready, and reads only its frame’s messages', () => {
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
    const conn = connectPlayer(frame, { iwadName: 'freedoom1.wad', iwad: new Uint8Array([73, 87, 65, 68]), slots: [{ name: 'doomsav0.dsg', bytes: new Uint8Array([1]) }] }, handlers, host);
    const deliver = (data: unknown, source: unknown = contentWindow, origin = 'https://ludexa.example.test') => listeners.forEach((fn) => fn({ data, source, origin } as MessageEvent));

    deliver({ type: 'ready' }, {}, 'https://ludexa.example.test');
    deliver({ type: 'ready' }, contentWindow, 'https://elsewhere.example.test');
    expect(posted).toEqual([]);
    deliver({ type: 'ready' });
    deliver({ type: 'ready' });
    expect(posted).toHaveLength(1);
    const start = posted[0] as { type: string; iwad: { name: string; bytes: ArrayBuffer }; saves: { name: string }[] };
    expect(start.type).toBe('start');
    expect(start.iwad.name).toBe('freedoom1.wad');
    expect(new Uint8Array(start.iwad.bytes)).toEqual(new Uint8Array([73, 87, 65, 68]));
    expect(start.saves.map((s) => s.name)).toEqual(['doomsav0.dsg']);

    deliver({ type: 'started' });
    deliver({ type: 'failed', reason: 'engine_error' });
    deliver({ type: 'quit' });
    expect(handlers.started).toHaveBeenCalledOnce();
    expect(handlers.failed).toHaveBeenCalledWith('engine_error');
    expect(handlers.quit).toHaveBeenCalledOnce();

    conn.key('ArrowUp', true);
    conn.requestSaves();
    expect(posted.slice(1)).toEqual([{ type: 'key', code: 'ArrowUp', down: true }, { type: 'saves' }]);
    conn.dispose();
    expect(listeners).toHaveLength(0);
  });
});
