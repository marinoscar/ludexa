/**
 * The player's Solitaire preferences that are not about the table's look or input
 * (issue #26): the next game's draw mode, scoring and Timed (R14: a game in progress
 * keeps its own), the timer, hints and auto-finish. Stored under `game.solitaire.<key>`
 * per profile, through the SDK's `GameSettings`; pure, no React, so the module's
 * `defaultMode` and `defaultOptions` read them without loading the view.
 *
 * Appearance keys are in `view/appearance.ts` (`APPEARANCE_KEYS`), input and motion keys
 * in `view/motion.ts` (`INTERACTION_KEYS`); the settings sheet edits all three.
 */
import type { GameSettings } from '@ludexa/game-sdk';
import type { ScoringMode, SolitaireOptions } from './engine/types';
import { optionsForMode, SOLITAIRE_MODES, type SolitaireModeId } from './manifest';

export const PREFERENCE_KEYS = {
  /** The mode a new game opens in (the library's Play). Default Draw 1. */
  drawMode: 'drawMode',
  /** The next game's scoring (3.1, 3.3, 3.4). Default Standard. */
  scoring: 'scoring',
  /** The next game's Timed scoring (3.2), with Standard only. Default off. */
  timed: 'timed',
  /** The Time in the status strip. Default shown. Active time is tracked either way. */
  showTimer: 'showTimer',
  /** The Hint button and the H key (5.2). Default on. */
  hints: 'hints',
  /** 5.4: offer Finish (`ask`, default), play it at once (`always`) or never (`off`). */
  autoFinish: 'autoFinish',
} as const;

export type AutoFinish = 'ask' | 'always' | 'off';

export interface Preferences {
  readonly drawMode: SolitaireModeId;
  readonly scoring: ScoringMode;
  readonly timed: boolean;
  readonly showTimer: boolean;
  readonly hints: boolean;
  readonly autoFinish: AutoFinish;
}

export const DEFAULT_PREFERENCES: Preferences = {
  drawMode: 'draw-1',
  scoring: 'standard',
  timed: false,
  showTimer: true,
  hints: true,
  autoFinish: 'ask',
};

export const SCORING_CHOICES: readonly { readonly id: ScoringMode; readonly label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'vegas', label: 'Vegas' },
  { id: 'none', label: 'No score' },
];

export const AUTO_FINISH_CHOICES: readonly { readonly id: AutoFinish; readonly label: string }[] = [
  { id: 'ask', label: 'Offer' },
  { id: 'always', label: 'Always' },
  { id: 'off', label: 'Off' },
];

function oneOf<T extends string>(ids: readonly T[], value: unknown, fallback: T): T {
  return ids.includes(value as T) ? (value as T) : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** The preferences from settings; a missing or unknown value falls back to its default. */
export function readPreferences(settings: Pick<GameSettings, 'get'>): Preferences {
  const get = (key: keyof Preferences) => settings.get<unknown>(PREFERENCE_KEYS[key], undefined);
  return {
    drawMode: oneOf(SOLITAIRE_MODES.map((m) => m.id), get('drawMode'), DEFAULT_PREFERENCES.drawMode),
    scoring: oneOf(SCORING_CHOICES.map((c) => c.id), get('scoring'), DEFAULT_PREFERENCES.scoring),
    timed: flag(get('timed'), DEFAULT_PREFERENCES.timed),
    showTimer: flag(get('showTimer'), DEFAULT_PREFERENCES.showTimer),
    hints: flag(get('hints'), DEFAULT_PREFERENCES.hints),
    autoFinish: oneOf(AUTO_FINISH_CHOICES.map((c) => c.id), get('autoFinish'), DEFAULT_PREFERENCES.autoFinish),
  };
}

/** The SDK's `GameModule.defaultMode`: the saved draw mode. */
export function preferredMode(settings: Pick<GameSettings, 'get'>): SolitaireModeId {
  return readPreferences(settings).drawMode;
}

/**
 * The engine options of a new game in `mode` from the saved preferences (scoring; Timed
 * only with Standard). The draw mode is the mode's own: the host chose the mode.
 */
export function preferredOptions(mode: SolitaireModeId, settings: Pick<GameSettings, 'get'>): SolitaireOptions {
  const p = readPreferences(settings);
  return optionsForMode(mode, { scoring: p.scoring, timed: p.scoring === 'standard' && p.timed });
}

/** What the next game would be dealt with, as the engine's board records it. */
export interface NextGame {
  readonly drawMode: 1 | 3;
  readonly scoring: ScoringMode;
  readonly timed: boolean;
}

/** The next game's choices from preferences (R14). */
export function nextGame(p: Preferences): NextGame {
  return { drawMode: p.drawMode === 'draw-3' ? 3 : 1, scoring: p.scoring, timed: p.scoring === 'standard' && p.timed };
}

/**
 * Which new-game choices differ from the game in progress (`board` of that game): the
 * settings sheet says they apply to the next game and offers to start one now.
 */
export function pendingChanges(current: NextGame, p: Preferences): { readonly drawMode: boolean; readonly scoring: boolean } {
  const next = nextGame(p);
  return { drawMode: next.drawMode !== current.drawMode, scoring: next.scoring !== current.scoring || next.timed !== current.timed };
}

/**
 * 5.4: what the table does once auto-finish is possible (stock and waste empty, every
 * tableau card face up): show the Finish offer (`offer`), finish at once (`auto`), or
 * nothing (`none`). Before that point it is always `none`.
 */
export function finishPolicy(p: Pick<Preferences, 'autoFinish'>, finishable: boolean): 'offer' | 'auto' | 'none' {
  if (!finishable || p.autoFinish === 'off') return 'none';
  return p.autoFinish === 'always' ? 'auto' : 'offer';
}
