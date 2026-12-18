/**
 * Sound and display settings (#93), stored per profile under the game's own
 * keys, read and written through the SDK's settings (local only, never synced
 * as content). Ludexa's own Sound switch (`ludexa.sound`) also mutes the game:
 * the game's mute can only add to it.
 */
import { SETTINGS_KEYS, type GameSettings } from '@ludexa/game-sdk';
import type { AudioMix } from '../runtime/sound-mix';

export const MUSIC_VOLUME_SETTING = 'sound.music';
export const EFFECTS_VOLUME_SETTING = 'sound.effects';
export const GAME_MUTE_SETTING = 'sound.muted';
/** null (unset): follow the device's reduced-motion preference. */
export const REDUCED_FLASHING_SETTING = 'display.reducedFlashing';
export const HUD_SETTING = 'display.hud';
export const RETRO_SCREEN_SETTING = 'display.retroScreen';
/** Sound text cues (#95): a short line for each important sound effect. */
export const SOUND_CUES_SETTING = 'display.soundCues';

export const DEFAULT_MUSIC = 70;
export const DEFAULT_EFFECTS = 100;

export interface Presentation {
  /** 0–100. */
  readonly music: number;
  /** 0–100. */
  readonly effects: number;
  /** The game's own mute. */
  readonly muted: boolean;
  /** Ludexa's Sound switch is off: the game is silent whatever its own settings say. */
  readonly ludexaMuted: boolean;
  /** null: follow the device. */
  readonly reducedFlashing: boolean | null;
  /** The level and time line under the picture. */
  readonly hud: boolean;
  /** Optional screen lines over the picture. */
  readonly retroScreen: boolean;
  /** Show important sound effects as short text (#95). */
  readonly soundCues: boolean;
}

type Reader = Pick<GameSettings, 'get'>;

const percent = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : fallback);
const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

export function readPresentation(settings: Reader): Presentation {
  const reduced = settings.get<unknown>(REDUCED_FLASHING_SETTING, null);
  return {
    music: percent(settings.get<unknown>(MUSIC_VOLUME_SETTING, null), DEFAULT_MUSIC),
    effects: percent(settings.get<unknown>(EFFECTS_VOLUME_SETTING, null), DEFAULT_EFFECTS),
    muted: flag(settings.get<unknown>(GAME_MUTE_SETTING, null), false),
    ludexaMuted: settings.get<unknown>(SETTINGS_KEYS.sound, null) === false,
    reducedFlashing: typeof reduced === 'boolean' ? reduced : null,
    hud: flag(settings.get<unknown>(HUD_SETTING, null), true),
    retroScreen: flag(settings.get<unknown>(RETRO_SCREEN_SETTING, null), false),
    soundCues: flag(settings.get<unknown>(SOUND_CUES_SETTING, null), false),
  };
}

/** The mix the runtime plays with. */
export function audioMixOf(p: Presentation): AudioMix {
  return { muted: p.muted || p.ludexaMuted, music: p.music / 100, effects: p.effects / 100 };
}

/** Whether flashes are suppressed now: the player's choice, else the device's reduced motion. */
export function flashingReduced(p: Presentation, prefersReducedMotion: boolean): boolean {
  return p.reducedFlashing ?? prefersReducedMotion;
}

export function prefersReducedMotion(win: Pick<Window, 'matchMedia'> | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  try {
    return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

const KEYS: Record<Exclude<keyof Presentation, 'ludexaMuted'>, string> = {
  music: MUSIC_VOLUME_SETTING,
  effects: EFFECTS_VOLUME_SETTING,
  muted: GAME_MUTE_SETTING,
  reducedFlashing: REDUCED_FLASHING_SETTING,
  hud: HUD_SETTING,
  retroScreen: RETRO_SCREEN_SETTING,
  soundCues: SOUND_CUES_SETTING,
};

/** Store one changed value; returns the new presentation. */
export function writePresentation(settings: Pick<GameSettings, 'set'>, current: Presentation, change: Partial<Omit<Presentation, 'ludexaMuted'>>): Presentation {
  const next = { ...current, ...change };
  for (const key of Object.keys(change) as Array<keyof typeof KEYS>) void settings.set(KEYS[key], next[key]);
  return next;
}
