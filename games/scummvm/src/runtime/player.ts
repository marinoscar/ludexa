/**
 * The game's side of ScummVM's player page (#171). ScummVM runs as a separate program
 * in its own frame (engine/player.html, served from this origin under `ENGINE_PATH`);
 * the game talks to it only through messages, and the frame's removal ends it, its
 * memory and its input handlers included. The game sends the chosen adventure's
 * files and its saves (and which save to continue from); the player sends the saves
 * back whenever ScummVM writes one, so a save in the game's own menu is kept at once.
 */
import { SAVE_NAME } from '../engine';
import { ENGINE_VERSION } from './version';

export const ENGINE_PATH = `/engines/scummvm/${ENGINE_VERSION}/`;
export const PLAYER_URL = `${ENGINE_PATH}player.html`;

export interface SaveFile {
  readonly name: string;
  readonly bytes: ArrayBuffer;
}

export type PlayerMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'started' }
  | { readonly type: 'quit' }
  | { readonly type: 'failed'; readonly reason: string }
  | { readonly type: 'saves'; readonly saves: readonly SaveFile[] };

/** A message from the player, checked; anything else is null. */
export function parsePlayerMessage(data: unknown): PlayerMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  switch (m.type) {
    case 'ready':
    case 'started':
    case 'quit':
      return { type: m.type };
    case 'failed':
      return { type: 'failed', reason: typeof m.reason === 'string' ? m.reason.slice(0, 40) : 'engine_error' };
    case 'saves': {
      if (!Array.isArray(m.saves) || m.saves.length > 200) return null;
      const saves: SaveFile[] = [];
      for (const s of m.saves as unknown[]) {
        const e = s as Record<string, unknown> | null;
        if (!e || typeof e.name !== 'string' || !SAVE_NAME.test(e.name) || !(e.bytes instanceof ArrayBuffer)) return null;
        saves.push({ name: e.name, bytes: e.bytes });
      }
      return { type: 'saves', saves };
    }
    default:
      return null;
  }
}

export interface PlayerHandlers {
  started(): void;
  saves(saves: readonly SaveFile[]): void;
  quit(): void;
  failed(reason: string): void;
}

export interface PlayerConnection {
  key(code: string, down: boolean): void;
  /** A click at the pointer's place in the game (button 2: the right button). */
  click(button: 0 | 2): void;
  /** Opens ScummVM's menu: save, load, options, quit. */
  menu(): void;
  /** Asks the player for the saves now (they also arrive by themselves when they change). */
  requestSaves(): void;
  dispose(): void;
}

export interface AdventureFiles {
  /** The adventure's files, relative to its folder. */
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly saves: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** The save to continue from, or null for a new game. */
  readonly load: string | null;
}

/**
 * Connects to the player in `frame`: when it says it is ready, sends the adventure.
 * Only messages from that frame's window, on this origin, are read.
 */
export function connectPlayer(frame: HTMLIFrameElement, game: AdventureFiles, handlers: PlayerHandlers, host: Pick<Window, 'addEventListener' | 'removeEventListener' | 'location'> = window): PlayerConnection {
  const origin = host.location.origin;
  const send = (message: unknown, transfer: Transferable[] = []) => frame.contentWindow?.postMessage(message, origin, transfer);
  let sent = false;
  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    const message = parsePlayerMessage(event.data);
    if (!message) return;
    if (message.type === 'ready') {
      if (sent) return;
      sent = true;
      const files = game.files.map((f) => ({ path: f.path, bytes: f.bytes.slice().buffer as ArrayBuffer }));
      const saves = game.saves.map((s) => ({ name: s.name, bytes: s.bytes.slice().buffer as ArrayBuffer }));
      const load = game.load && saves.some((s) => s.name === game.load) ? game.load : undefined;
      send({ type: 'start', files, saves, load }, [...files.map((f) => f.bytes), ...saves.map((s) => s.bytes)]);
    } else if (message.type === 'started') handlers.started();
    else if (message.type === 'saves') handlers.saves(message.saves);
    else if (message.type === 'quit') handlers.quit();
    else handlers.failed(message.reason);
  };
  host.addEventListener('message', onMessage as EventListener);
  return {
    key: (code, down) => send({ type: 'key', code, down }),
    click: (button) => {
      send({ type: 'mouse', button, down: true });
      send({ type: 'mouse', button, down: false });
    },
    menu: () => send({ type: 'menu' }),
    requestSaves: () => send({ type: 'saves' }),
    dispose: () => host.removeEventListener('message', onMessage as EventListener),
  };
}
