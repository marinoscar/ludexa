/**
 * The game's side of the engine's player page (#170). The DOOM engine runs as a
 * separate program in its own frame (engine/player.html, served from this origin
 * under `ENGINE_PATH`); the game talks to it only through messages, and the frame's
 * removal ends it, its memory and its keyboard handlers included. The game sends the
 * chosen game file and its save slots; the player sends back the slots whenever the
 * engine writes one, so a save in the game's own menu is kept at once.
 */
import { ENGINE_VERSION } from './version';

export const ENGINE_PATH = `/engines/doom/${ENGINE_VERSION}/`;
export const PLAYER_URL = `${ENGINE_PATH}player.html`;

const SLOT = /^doomsav[0-9]\.dsg$/;
const IWAD = /^[a-z0-9]+\.wad$/;

export interface SlotFile {
  readonly name: string;
  readonly bytes: ArrayBuffer;
}

export type PlayerMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'started' }
  | { readonly type: 'quit' }
  | { readonly type: 'failed'; readonly reason: string }
  | { readonly type: 'saves'; readonly saves: readonly SlotFile[] };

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
      if (!Array.isArray(m.saves) || m.saves.length > 10) return null;
      const saves: SlotFile[] = [];
      for (const s of m.saves as unknown[]) {
        const e = s as Record<string, unknown> | null;
        if (!e || typeof e.name !== 'string' || !SLOT.test(e.name) || !(e.bytes instanceof ArrayBuffer)) return null;
        saves.push({ name: e.name, bytes: e.bytes });
      }
      return { type: 'saves', saves };
    }
    default:
      return null;
  }
}

/** The engine's file name for a game file in the pack (its last path part, lowercase). */
export function iwadName(file: string): string | null {
  const name = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
  return IWAD.test(name) ? name : null;
}

export interface PlayerHandlers {
  started(): void;
  saves(saves: readonly SlotFile[]): void;
  quit(): void;
  failed(reason: string): void;
}

export interface PlayerConnection {
  key(code: string, down: boolean): void;
  /** Asks the player for the slots now (they also arrive by themselves when they change). */
  requestSaves(): void;
  dispose(): void;
}

/**
 * Connects to the player in `frame`: when it says it is ready, sends the game. Only
 * messages from that frame's window, on this origin, are read.
 */
export function connectPlayer(
  frame: HTMLIFrameElement,
  game: { readonly iwadName: string; readonly iwad: Uint8Array; readonly slots: readonly { name: string; bytes: Uint8Array }[] },
  handlers: PlayerHandlers,
  host: Pick<Window, 'addEventListener' | 'removeEventListener' | 'location'> = window,
): PlayerConnection {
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
      const iwad = game.iwad.slice().buffer as ArrayBuffer;
      const saves = game.slots.map((s) => ({ name: s.name, bytes: s.bytes.slice().buffer as ArrayBuffer }));
      send({ type: 'start', iwad: { name: game.iwadName, bytes: iwad }, saves, args: [] }, [iwad, ...saves.map((s) => s.bytes)]);
    } else if (message.type === 'started') handlers.started();
    else if (message.type === 'saves') handlers.saves(message.saves);
    else if (message.type === 'quit') handlers.quit();
    else handlers.failed(message.reason);
  };
  host.addEventListener('message', onMessage as EventListener);
  return {
    key: (code, down) => send({ type: 'key', code, down }),
    requestSaves: () => send({ type: 'saves' }),
    dispose: () => host.removeEventListener('message', onMessage as EventListener),
  };
}
