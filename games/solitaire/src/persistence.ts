/**
 * Save and resume (issue #25; design record section 10). Pure helpers over the engine's
 * save codec (`serializeGame` / `deserializeGame`, schema v3 with the v1 and v2
 * migrations) for the shell, the library card and the board. Storage itself is the SDK
 * session controller's, over the app's `SaveStorePort`: this module reads no storage, no
 * clock and no network.
 */
import type { SaveSummary, SaveSummaryInput } from '@ludexa/game-sdk';
import { InvalidStateError } from '@ludexa/game-sdk';
import { SAVE_SCHEMA_VERSION, type SolitaireGame, deserializeGame, displayScore, moveCount } from './engine/game';
import { SolitaireSaveError, type SaveErrorCode } from './engine/save';
import type { ScoringMode, SolitaireOptions } from './engine/types';
import { formatScore, formatTime } from './format';
import { SOLITAIRE_MODES, type SolitaireModeId, optionsForMode } from './manifest';

/**
 * What the player is told when a save could not be opened. The save is kept (marked
 * abandoned by the SDK controller, or quarantined by the shell), never deleted, and a
 * new game has started. Calm wording: no error colour, nothing in front of play.
 */
export const SAVE_SET_ASIDE_MESSAGE =
  'Your saved game could not be opened. It was kept aside, and a new game has started.';

export type ReadSaveOutcome =
  | { readonly ok: true; readonly game: SolitaireGame; readonly migrated: boolean }
  | { readonly ok: false; readonly reason: SaveErrorCode | 'unreadable'; readonly message: string };

/**
 * Decode a stored game of any known schema version without throwing: `{ ok: true, game,
 * migrated }` (migrated: it was written by an earlier version and will be rewritten in
 * v3 at the next save), or `{ ok: false, reason }` for a save that must be set aside.
 * A save that is not even shaped like a save (a thrown non-`InvalidStateError`) reads as
 * `unreadable`: never a crash, never a silent reset.
 */
export function readSave(data: unknown, saveSchemaVersion: number = SAVE_SCHEMA_VERSION): ReadSaveOutcome {
  try {
    const game = deserializeGame(data, saveSchemaVersion);
    return { ok: true, game, migrated: saveSchemaVersion !== SAVE_SCHEMA_VERSION };
  } catch (error) {
    if (error instanceof SolitaireSaveError) return { ok: false, reason: error.reason, message: error.message };
    if (error instanceof InvalidStateError) return { ok: false, reason: 'unreadable', message: error.message };
    return { ok: false, reason: 'unreadable', message: error instanceof Error ? error.message : 'unreadable save' };
  }
}

const SCORING_LABELS: Record<ScoringMode, string> = { standard: 'Standard', vegas: 'Vegas', none: 'No score' };

/** A saved game as the library's "Resume" card shows it (the SDK's `SaveSummary`, plus Solitaire's fields). */
export interface SolitaireSaveSummary extends SaveSummary {
  readonly mode: SolitaireModeId;
  /** "Draw 1" or "Draw 3". */
  readonly modeLabel: string;
  readonly scoring: ScoringMode;
  readonly timed: boolean;
  /** "Standard", "Standard, timed", "Vegas" or "No score". */
  readonly scoringLabel: string;
  /** The move count (the undo stack's length). */
  readonly moves: number;
  readonly activeMs: number;
  /** `formatTime(activeMs)`. */
  readonly time: string;
  /** `displayScore(game, activeMs)`: null for None. */
  readonly score: number | null;
  /** `formatScore(scoring, score)`: "" for None. */
  readonly scoreText: string;
  readonly seed: number;
  /** "Deal 123456789" (D6: never more than the number). */
  readonly deal: string;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** "Draw 3 · 24 moves · 3:05". */
  readonly text: string;
}

/** The mode id of a game: its draw mode (scoring and Timed are new-game options, R14). */
export function modeOfGame(game: SolitaireGame): SolitaireModeId {
  return game.board.drawMode === 3 ? 'draw-3' : 'draw-1';
}

/** Describe a decoded game and its active time for the library card. */
export function summarizeGame(game: SolitaireGame, activeMs: number): SolitaireSaveSummary {
  const mode = modeOfGame(game);
  const modeLabel = SOLITAIRE_MODES.find((m) => m.id === mode)?.label ?? mode;
  const { scoring, timed, seed } = game.board;
  const moves = moveCount(game);
  const ms = Number.isFinite(activeMs) && activeMs > 0 ? activeMs : 0;
  const time = formatTime(ms);
  const score = displayScore(game, ms);
  return {
    mode,
    modeLabel,
    scoring,
    timed,
    scoringLabel: scoring === 'standard' && timed ? 'Standard, timed' : SCORING_LABELS[scoring],
    moves,
    activeMs: ms,
    time,
    score,
    scoreText: formatScore(scoring, score),
    seed,
    deal: `Deal ${seed}`,
    canUndo: game.history.length > 0,
    canRedo: game.redo.length > 0,
    text: `${modeLabel} · ${moves} ${moves === 1 ? 'move' : 'moves'} · ${time}`,
  };
}

/**
 * The SDK's `GameModule.summarizeSave`: a stored save (any known schema version) as
 * the library card shows it, or null when it cannot be read (the shell sets it aside).
 * The game's own draw mode wins over the save's `mode` field.
 */
export function summarizeSave(save: SaveSummaryInput): SolitaireSaveSummary | null {
  const read = readSave(save.state, save.saveSchemaVersion);
  if (!read.ok) return null;
  return summarizeGame(read.game, save.activeMs);
}

/** Is `mode` one of Solitaire's modes? */
export function isSolitaireMode(mode: string): mode is SolitaireModeId {
  return SOLITAIRE_MODES.some((m) => m.id === mode);
}

/** The player's choices for a new game (settings); a game in progress keeps its own (R14). */
export interface NewGamePreferences {
  readonly scoring?: ScoringMode;
  readonly timed?: boolean;
}

/**
 * The SDK's `GameModule.defaultOptions`: the engine options of a new game in `mode`.
 * They apply only when no game of that profile and mode is in progress; a resumed game
 * keeps the seed, draw mode, scoring and Timed it was dealt with. An unknown mode falls
 * back to Draw 1.
 */
export function newGameOptions(mode: string, preferences: NewGamePreferences = {}): SolitaireOptions {
  return optionsForMode(isSolitaireMode(mode) ? mode : 'draw-1', preferences);
}
