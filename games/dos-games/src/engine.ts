import type { GameEngine } from '@ludexa/game-sdk';
import { decodeState } from '@ludexa/game-sdk';

/**
 * DOS Games (#172): the player picks one of the DOS programs on the server's DOS
 * games pack and plays it in DOSBox. The emulator runs in the view; what the engine
 * keeps is the durable part: which game is open, and each game's own changes to its
 * drive (its save files and settings, from DOSBox's `persist`), base64, so a game
 * resumes where it was saved on this account's other devices too. Nothing of the
 * pack itself is ever in the state: it is the server's files, on this device only.
 */
export const GAME_ID = 'dos-games';
export const SAVE_SCHEMA_VERSION = 1;

/** The largest drive a save keeps, in base64 characters, for all games together (about 3 MB of changes). */
export const MAX_DRIVE_CHARS = 4 * 1024 * 1024;

export interface ChosenGame {
  /** The game's id in the pack. */
  readonly id: string;
  readonly title: string;
}

export interface DosState {
  /** The open game, or null while the player picks one. */
  readonly game: ChosenGame | null;
  /** Each game's saved drive changes, by game id (base64). */
  readonly drives: Readonly<Record<string, string>>;
  /** How many times a game was saved. */
  readonly saves: number;
  readonly savedAt: number | null;
  readonly ended: boolean;
}

export type DosAction =
  | { readonly type: 'choose'; readonly game: ChosenGame }
  | { readonly type: 'close' }
  | { readonly type: 'save'; readonly drive: string | null; readonly at: number }
  | { readonly type: 'end' };

export type DosOptions = Record<string, never>;

export interface DosResult {
  readonly outcome: 'played';
  readonly games: number;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const isGame = (v: unknown): v is ChosenGame =>
  typeof v === 'object' && v !== null && typeof (v as ChosenGame).id === 'string' && ID.test((v as ChosenGame).id) && typeof (v as ChosenGame).title === 'string' && (v as ChosenGame).title.length > 0 && (v as ChosenGame).title.length <= 120;

const driveChars = (drives: Readonly<Record<string, string>>) => Object.values(drives).reduce((n, d) => n + d.length, 0);

function isDosState(value: unknown): value is DosState {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  if (s.game !== null && !isGame(s.game)) return false;
  if (typeof s.drives !== 'object' || s.drives === null || Array.isArray(s.drives)) return false;
  const drives = s.drives as Record<string, unknown>;
  if (!Object.entries(drives).every(([id, d]) => ID.test(id) && typeof d === 'string' && d.length > 0 && BASE64.test(d))) return false;
  if (driveChars(drives as Record<string, string>) > MAX_DRIVE_CHARS) return false;
  if (typeof s.saves !== 'number' || !Number.isInteger(s.saves) || s.saves < 0) return false;
  if (s.savedAt !== null && (typeof s.savedAt !== 'number' || !Number.isFinite(s.savedAt))) return false;
  return typeof s.ended === 'boolean';
}

export const dosEngine: GameEngine<DosState, DosAction, DosOptions, DosResult> = {
  create: () => ({ game: null, drives: {}, saves: 0, savedAt: null, ended: false }),

  reduce(state, action) {
    if (state.ended) return { error: 'game_over' };
    switch (action.type) {
      case 'choose':
        if (!isGame(action.game)) return { error: 'bad_game' };
        return { state: { ...state, game: { id: action.game.id, title: action.game.title.slice(0, 120) } }, events: [{ type: 'chosen', payload: action.game.id }] };
      case 'close':
        return { state: { ...state, game: null } };
      case 'save': {
        if (!state.game) return { error: 'no_game' };
        if (action.drive !== null && (action.drive === '' || !BASE64.test(action.drive))) return { error: 'bad_drive' };
        const drives = { ...state.drives };
        if (action.drive === null) delete drives[state.game.id];
        else drives[state.game.id] = action.drive;
        if (driveChars(drives) > MAX_DRIVE_CHARS) return { error: 'drive_too_large' };
        return { state: { ...state, drives, saves: state.saves + 1, savedAt: action.at }, events: [{ type: 'saved' }] };
      }
      case 'end':
        return { state: { ...state, game: null, ended: true }, events: [{ type: 'ended' }] };
      default:
        return { error: 'unknown_action' };
    }
  },

  validate: isDosState,
  serialize: (state) => ({ ...state, drives: { ...state.drives } }),
  deserialize: (data, version) => decodeState<DosState>(dosEngine, data, version, SAVE_SCHEMA_VERSION, GAME_ID),
  isFinished: (state) => state.ended,
  getResult: (state) => (state.ended ? { outcome: 'played', games: Object.keys(state.drives).length } : null),
};

/** Bytes to base64 and back, in chunks (a drive can be megabytes). */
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
