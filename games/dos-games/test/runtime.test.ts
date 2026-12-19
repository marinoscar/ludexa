import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENGINE_DIR, ENGINE_VERSION as BUILT_VERSION, engineFiles, patchEmulators } from '../engine-files.mjs';
import { dosboxConf, ENGINE_PATH, ENGINE_VERSION } from '../src/runtime/dosbox';
import { dosKey, dosKeyForChar, KEY, stickKeys } from '../src/runtime/keys';
import { canRunWasm } from '../src/runtime/wasm';

describe('the DOS engine files', () => {
  it('the view loads the version the build ships, from the path the build writes', () => {
    expect(ENGINE_VERSION).toBe(BUILT_VERSION);
    expect(ENGINE_PATH).toBe(`/${ENGINE_DIR}/`);
    expect(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).dependencies.emulators).toBe(BUILT_VERSION);
  });

  it('ships the engine with its licence, and emulators.js with no eval', () => {
    const files = engineFiles();
    expect(files.map((f) => f.name)).toEqual(['emulators.js', 'wdosbox.js', 'wdosbox.wasm', 'wlibzip.js', 'wlibzip.wasm', 'LICENSE.txt']);
    const emulators = Buffer.from(files[0]!.bytes).toString('utf8');
    expect(emulators).not.toContain('eval.call(window');
    expect(emulators).toContain('document.createElement("script")');
    expect(Buffer.from(files[5]!.bytes).toString('utf8')).toMatch(/GNU GENERAL PUBLIC LICENSE/);
  });

  it('refuses to patch an emulators.js that does not have exactly one eval call', () => {
    expect(() => patchEmulators('nothing here')).toThrow(/found 0/);
    expect(() => patchEmulators('return eval.call(window,p),return eval.call(window,p),')).toThrow(/found 2/);
  });
});

describe('DOSBox configuration', () => {
  it('mounts the game as C: and starts its program; a batch file is called', () => {
    expect(dosboxConf({ start: 'TOWER.EXE' })).toContain('mount c .\nc:\nTOWER.EXE\n');
    expect(dosboxConf({ start: 'GO.BAT' })).toContain('\ncall GO.BAT\n');
  });

  it('refuses anything that is not a plain program name', () => {
    for (const start of ['a\nformat c:', 'X.EXE & DEL', '../X.EXE', 'README.TXT', '']) expect(() => dosboxConf({ start })).toThrow();
  });
});

describe('keys', () => {
  it('maps physical keys to DOSBox codes and drops the rest', () => {
    expect(dosKey('KeyA')).toBe(65);
    expect(dosKey('Digit0')).toBe(48);
    expect(dosKey('ArrowUp')).toBe(KEY.up);
    expect(dosKey('F1')).toBe(290);
    expect(dosKey('F12')).toBe(301);
    expect(dosKey('Numpad5')).toBe(325);
    expect(dosKey('ControlLeft')).toBe(341);
    expect(dosKey('MetaLeft')).toBeNull();
    expect(dosKey('AudioVolumeUp')).toBeNull();
  });

  it('types characters from the on-screen keyboard, with Shift where needed', () => {
    expect(dosKeyForChar('a')).toEqual({ code: 65, shift: false });
    expect(dosKeyForChar('A')).toEqual({ code: 65, shift: true });
    expect(dosKeyForChar('!')).toEqual({ code: 49, shift: true });
    expect(dosKeyForChar('é')).toBeNull();
  });

  it('turns the left stick into arrows past the dead zone', () => {
    expect(stickKeys(0.2, -0.3)).toEqual([]);
    expect(stickKeys(-0.9, 0.9)).toEqual([KEY.left, KEY.down]);
  });
});

describe('WebAssembly check', () => {
  it('answers false when the page may not compile WebAssembly', async () => {
    expect(await canRunWasm(null)).toBe(false);
    expect(await canRunWasm({ compile: () => Promise.reject(new Error('CSP')) })).toBe(false);
    expect(await canRunWasm({ compile: () => Promise.resolve({} as WebAssembly.Module) })).toBe(true);
  });
});
