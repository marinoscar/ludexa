import type { GameEngine } from '@ludexa/game-sdk';
import { decodeState } from '@ludexa/game-sdk';

/**
 * Classic Adventures (#171): the player picks one of the adventures on the server's
 * ScummVM pack (for example the freeware Lure of the Temptress) and plays it in
 * ScummVM. The engine runs in its own frame; what this keeps is the durable part:
 * which adventure is open, each adventure's save files (ScummVM's own, such as
 * `lure.001`), base64, and which one was written last, so Continue resumes there on
 * this account's other devices too. Nothing of the pack itself is ever in the state:
 * it is the server's files, on this device only.
 */
export const GAME_ID = 'scummvm';
export const SAVE_SCHEMA_VERSION = 1;

/** The largest set of saves a save keeps, in base64 characters, for all adventures together (about 6 MB). */
export const MAX_SAVE_CHARS = 8 * 1024 * 1024;

/** A ScummVM save file name, as the player page accepts it. */
export const SAVE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface ChosenGame {
  /** ScummVM's id for the adventure, for example `lure`. */
  readonly id: string;
  readonly title: string;
}

export interface ScummvmState {
  /** The open adventure, or null while the player picks one. */
  readonly game: ChosenGame | null;
  /** Each adventure's save files, by adventure id, then by file name (base64). */
  readonly files: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Each adventure's most recently written save, the one Continue opens. */
  readonly last: Readonly<Record<string, string>>;
  /** How many times the saves changed. */
  readonly saves: number;
  readonly savedAt: number | null;
  readonly ended: boolean;
}

export type ScummvmAction =
  | { readonly type: 'choose'; readonly game: ChosenGame }
  | { readonly type: 'close' }
  /** The open adventure's save files as the engine has them now (all of them, replacing the previous set). */
  | { readonly type: 'files'; readonly files: Readonly<Record<string, string>>; readonly at: number }
  | { readonly type: 'end' };

export type ScummvmOptions = Record<string, never>;

export interface ScummvmResult {
  readonly outcome: 'played';
  readonly games: number;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const isGame = (v: unknown): v is ChosenGame =>
  typeof v === 'object' && v !== null && typeof (v as ChosenGame).id === 'string' && ID.test((v as ChosenGame).id) && typeof (v as ChosenGame).title === 'string' && (v as ChosenGame).title.length > 0 && (v as ChosenGame).title.length <= 120;

const isFileSet = (v: unknown): v is Record<string, string> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= 200 && Object.entries(v).every(([name, data]) => SAVE_NAME.test(name) && typeof data === 'string' && BASE64.test(data));

/** All saves' size in base64 characters. */
export const fileChars = (files: ScummvmState['files']) => Object.values(files).reduce((n, set) => n + Object.values(set).reduce((m, d) => m + d.length, 0), 0);

function isScummvmState(value: unknown): value is ScummvmState {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  if (s.game !== null && !isGame(s.game)) return false;
  if (typeof s.files !== 'object' || s.files === null || Array.isArray(s.files)) return false;
  if (!Object.entries(s.files as Record<string, unknown>).every(([id, set]) => ID.test(id) && isFileSet(set))) return false;
  if (fileChars(s.files as ScummvmState['files']) > MAX_SAVE_CHARS) return false;
  if (typeof s.last !== 'object' || s.last === null || Array.isArray(s.last)) return false;
  const files = s.files as ScummvmState['files'];
  if (!Object.entries(s.last as Record<string, unknown>).every(([id, name]) => typeof name === 'string' && files[id]?.[name] !== undefined)) return false;
  if (typeof s.saves !== 'number' || !Number.isInteger(s.saves) || s.saves < 0) return false;
  if (s.savedAt !== null && (typeof s.savedAt !== 'number' || !Number.isFinite(s.savedAt))) return false;
  return typeof s.ended === 'boolean';
}

/** Which file changed between two sets (added or different), the newest write; null when none did. */
export function changedFile(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): string | null {
  const changed = Object.keys(after).filter((name) => before[name] !== after[name]).sort();
  return changed.length > 0 ? changed[changed.length - 1]! : null;
}

export const scummvmEngine: GameEngine<ScummvmState, ScummvmAction, ScummvmOptions, ScummvmResult> = {
  create: () => ({ game: null, files: {}, last: {}, saves: 0, savedAt: null, ended: false }),

  reduce(state, action) {
    if (state.ended) return { error: 'game_over' };
    switch (action.type) {
      case 'choose':
        if (!isGame(action.game)) return { error: 'bad_game' };
        return { state: { ...state, game: { id: action.game.id, title: action.game.title.slice(0, 120) } }, events: [{ type: 'chosen', payload: action.game.id }] };
      case 'close':
        return { state: { ...state, game: null } };
      case 'files': {
        if (!state.game) return { error: 'no_game' };
        if (!isFileSet(action.files)) return { error: 'bad_files' };
        const id = state.game.id;
        const before = state.files[id] ?? {};
        const files = { ...state.files };
        const last = { ...state.last };
        if (Object.keys(action.files).length === 0) {
          delete files[id];
          delete last[id];
        } else {
          files[id] = { ...action.files };
          const changed = changedFile(before, action.files);
          if (changed) last[id] = changed;
          else if (!(last[id] && action.files[last[id]!] !== undefined)) last[id] = Object.keys(action.files).sort().pop()!;
        }
        if (fileChars(files) > MAX_SAVE_CHARS) return { error: 'files_too_large' };
        return { state: { ...state, files, last, saves: state.saves + 1, savedAt: action.at }, events: [{ type: 'saved' }] };
      }
      case 'end':
        return { state: { ...state, game: null, ended: true }, events: [{ type: 'ended' }] };
      default:
        return { error: 'unknown_action' };
    }
  },

  validate: isScummvmState,
  serialize: (state) => ({ ...state, files: Object.fromEntries(Object.entries(state.files).map(([id, set]) => [id, { ...set }])), last: { ...state.last } }),
  deserialize: (data, version) => decodeState<ScummvmState>(scummvmEngine, data, version, SAVE_SCHEMA_VERSION, GAME_ID),
  isFinished: (state) => state.ended,
  getResult: (state) => (state.ended ? { outcome: 'played', games: Object.keys(state.files).length } : null),
};

/** Bytes to base64 and back, in chunks. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}
