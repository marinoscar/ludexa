/**
 * DOSBox in the page (#172): js-dos's `emulators` (GPL-2.0), shipped with the web
 * build at `/engines/js-dos/<version>/` (apps/web/build-config/dos-engine.ts) and
 * loaded only when a DOS game opens. It runs in the page ("direct" mode): js-dos's
 * worker mode starts a blob: worker, which the app's Content Security Policy refuses.
 * Nothing is fetched from another host.
 */
import type { DosGame } from '@ludexa/game-packs';

export const ENGINE_VERSION = '8.5.3';
export const ENGINE_PATH = `/engines/js-dos/${ENGINE_VERSION}/`;

/** The part of js-dos's command interface the view uses. */
export interface DosCommandInterface {
  width(): number;
  height(): number;
  soundFrequency(): number;
  sendKeyEvent(code: number, pressed: boolean): void;
  sendMouseMotion(x: number, y: number): void;
  sendMouseButton(button: number, pressed: boolean): void;
  persist(onlyChanges?: boolean): Promise<Uint8Array | null>;
  pause(): void;
  resume(): void;
  mute(): void;
  unmute(): void;
  exit(): Promise<void>;
  events(): {
    onFrameSize(fn: (w: number, h: number) => void): void;
    onFrame(fn: (rgb: Uint8Array | null, rgba: Uint8Array | null) => void): void;
    onSoundPush(fn: (samples: Float32Array) => void): void;
    onExit(fn: () => void): void;
  };
}

type InitEntry = { dosboxConf: string; jsdosConf: { version: string } } | { path: string; contents: Uint8Array } | Uint8Array;

interface Emulators {
  pathPrefix: string;
  dosboxDirect(init: InitEntry[]): Promise<DosCommandInterface>;
}

declare global {
  interface Window {
    emulators?: Emulators;
  }
}

let loading: Promise<Emulators> | null = null;

/** Loads emulators.js once, by a <script> element from this origin. */
export function loadEmulators(doc: Document = document): Promise<Emulators> {
  loading ??= new Promise<Emulators>((resolve, reject) => {
    const ready = () => {
      const emulators = doc.defaultView?.emulators;
      if (!emulators) return reject(new Error('the DOS engine did not load'));
      emulators.pathPrefix = ENGINE_PATH;
      resolve(emulators);
    };
    if (doc.defaultView?.emulators) return ready();
    const script = doc.createElement('script');
    script.src = `${ENGINE_PATH}emulators.js`;
    script.onload = ready;
    script.onerror = () => reject(new Error('the DOS engine could not be loaded'));
    doc.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** DOSBox's configuration: the game's folder is drive C, and its program starts. */
export function dosboxConf(game: Pick<DosGame, 'start'>): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._()&!'+-]{0,63}$/.test(game.start) || !/\.(exe|com|bat)$/i.test(game.start)) throw new Error('not a program name');
  const start = /\.bat$/i.test(game.start) ? `call ${game.start}` : game.start;
  return ['[sdl]', 'autolock=false', '[cpu]', 'cycles=auto', '[autoexec]', 'echo off', 'mount c .', 'c:', start, ''].join('\n');
}

/** Starts a game: its files, and its saved drive changes when it has some. */
export async function startDos(
  emulators: Emulators,
  game: Pick<DosGame, 'start'>,
  files: readonly { path: string; contents: Uint8Array }[],
  saved: Uint8Array | null,
): Promise<DosCommandInterface> {
  const init: InitEntry[] = [{ dosboxConf: dosboxConf(game), jsdosConf: { version: '8' } }, ...files.map((f) => ({ path: f.path, contents: f.contents }))];
  if (saved && saved.byteLength > 0) init.push(saved);
  return emulators.dosboxDirect(init);
}
