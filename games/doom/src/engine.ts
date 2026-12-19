import type { GameEngine } from '@ludexa/game-sdk';
import { decodeState } from '@ludexa/game-sdk';

/**
 * Classic Shooter (#170): the player picks one of the DOOM-engine games on the
 * server's pack (Freedoom, or the owner's own) and plays it in Chocolate Doom. The
 * engine runs in its own frame; what this keeps is the durable part: which game is
 * open, and each game's save slots (DOOM's own `doomsav0.dsg` … `doomsav5.dsg`),
 * base64, so a saved game resumes on this account's other devices too. Nothing of
 * the pack itself is ever in the state: it is the server's files, on this device only.
 */
export const GAME_ID = 'doom';
export const SAVE_SCHEMA_VERSION = 1;

/** The largest set of save slots a save keeps, in base64 characters, for all games together (about 6 MB). */
export const MAX_SAVE_CHARS = 8 * 1024 * 1024;

/** DOOM's save slot file names. */
export const SLOT = /^doomsav[0-9]\.dsg$/;

export interface ChosenGame {
  /** The game's id in the pack, for example `freedoom1`. */
  readonly id: string;
  readonly title: string;
}

export interface DoomState {
  /** The open game, or null while the player picks one. */
  readonly game: ChosenGame | null;
  /** Each game's save slots, by game id, then by slot file name (base64). */
  readonly slots: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** How many times the slots changed. */
  readonly saves: number;
  readonly savedAt: number | null;
  readonly ended: boolean;
}

export type DoomAction =
  | { readonly type: 'choose'; readonly game: ChosenGame }
  | { readonly type: 'close' }
  /** The open game's slots as the engine has them now (all of them, replacing the previous set). */
  | { readonly type: 'slots'; readonly slots: Readonly<Record<string, string>>; readonly at: number }
  | { readonly type: 'end' };

export type DoomOptions = Record<string, never>;

export interface DoomResult {
  readonly outcome: 'played';
  readonly games: number;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const isGame = (v: unknown): v is ChosenGame =>
  typeof v === 'object' && v !== null && typeof (v as ChosenGame).id === 'string' && ID.test((v as ChosenGame).id) && typeof (v as ChosenGame).title === 'string' && (v as ChosenGame).title.length > 0 && (v as ChosenGame).title.length <= 120;

const isSlotSet = (v: unknown): v is Record<string, string> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.entries(v).every(([name, data]) => SLOT.test(name) && typeof data === 'string' && BASE64.test(data));

/** All slots' size in base64 characters. */
export const slotChars = (slots: DoomState['slots']) => Object.values(slots).reduce((n, set) => n + Object.values(set).reduce((m, d) => m + d.length, 0), 0);

function isDoomState(value: unknown): value is DoomState {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  if (s.game !== null && !isGame(s.game)) return false;
  if (typeof s.slots !== 'object' || s.slots === null || Array.isArray(s.slots)) return false;
  if (!Object.entries(s.slots as Record<string, unknown>).every(([id, set]) => ID.test(id) && isSlotSet(set))) return false;
  if (slotChars(s.slots as DoomState['slots']) > MAX_SAVE_CHARS) return false;
  if (typeof s.saves !== 'number' || !Number.isInteger(s.saves) || s.saves < 0) return false;
  if (s.savedAt !== null && (typeof s.savedAt !== 'number' || !Number.isFinite(s.savedAt))) return false;
  return typeof s.ended === 'boolean';
}

export const doomEngine: GameEngine<DoomState, DoomAction, DoomOptions, DoomResult> = {
  create: () => ({ game: null, slots: {}, saves: 0, savedAt: null, ended: false }),

  reduce(state, action) {
    if (state.ended) return { error: 'game_over' };
    switch (action.type) {
      case 'choose':
        if (!isGame(action.game)) return { error: 'bad_game' };
        return { state: { ...state, game: { id: action.game.id, title: action.game.title.slice(0, 120) } }, events: [{ type: 'chosen', payload: action.game.id }] };
      case 'close':
        return { state: { ...state, game: null } };
      case 'slots': {
        if (!state.game) return { error: 'no_game' };
        if (!isSlotSet(action.slots)) return { error: 'bad_slots' };
        const slots = { ...state.slots };
        if (Object.keys(action.slots).length === 0) delete slots[state.game.id];
        else slots[state.game.id] = { ...action.slots };
        if (slotChars(slots) > MAX_SAVE_CHARS) return { error: 'slots_too_large' };
        return { state: { ...state, slots, saves: state.saves + 1, savedAt: action.at }, events: [{ type: 'saved' }] };
      }
      case 'end':
        return { state: { ...state, game: null, ended: true }, events: [{ type: 'ended' }] };
      default:
        return { error: 'unknown_action' };
    }
  },

  validate: isDoomState,
  serialize: (state) => ({ ...state, slots: Object.fromEntries(Object.entries(state.slots).map(([id, set]) => [id, { ...set }])) }),
  deserialize: (data, version) => decodeState<DoomState>(doomEngine, data, version, SAVE_SCHEMA_VERSION, GAME_ID),
  isFinished: (state) => state.ended,
  getResult: (state) => (state.ended ? { outcome: 'played', games: Object.keys(state.slots).length } : null),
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
