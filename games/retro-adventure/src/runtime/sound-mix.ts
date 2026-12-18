/**
 * Music and effects volumes for the legacy engine (#93). The upstream plays
 * every sound through Phaser's `SoundManager.add` (its `play(key)` calls it),
 * so wrapping `add` once per session gives each sound its category's volume
 * at the moment it starts, and `apply` moves every sound already playing.
 * Mute is Phaser's own master mute. Nothing here reaches the network or
 * stores anything; the view keeps the player's choice in settings.
 */

/** The player's mix: each volume is 0–1; `muted` silences everything. */
export interface AudioMix {
  readonly muted: boolean;
  readonly music: number;
  readonly effects: number;
}

export const DEFAULT_MIX: AudioMix = { muted: false, music: 1, effects: 1 };

const unit = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback);

/** A mix with every value in range (a bad value takes the default). */
export function clampMix(mix: Partial<AudioMix> | null | undefined): AudioMix {
  return { muted: mix?.muted === true, music: unit(mix?.music, DEFAULT_MIX.music), effects: unit(mix?.effects, DEFAULT_MIX.effects) };
}

/** Upstream music lives under a `music/` folder; everything else is an effect. */
export function isMusicPath(path: string): boolean {
  return /(^|\/)music\//i.test(path);
}

export interface SoundLike {
  key: string;
  volume: number;
}

export interface SoundManagerLike {
  mute: boolean;
  add(key: string, volume?: number, loop?: boolean, connect?: boolean): SoundLike;
  /** Phaser 2 keeps every sound it made here. */
  _sounds?: SoundLike[];
}

export interface SoundMixer {
  apply(mix: AudioMix): void;
}

/** Wrap one session's sound manager; `isMusic` says which keys are music; `onEffect` hears each effect as it starts. */
export function mixSounds(manager: SoundManagerLike, isMusic: (key: string) => boolean, initial: AudioMix, onEffect?: (key: string) => void): SoundMixer {
  const base = new WeakMap<SoundLike, number>();
  let mix = clampMix(initial);
  const level = (sound: SoundLike) => (base.get(sound) ?? 1) * (isMusic(sound.key) ? mix.music : mix.effects);
  const upstreamAdd = manager.add;
  manager.add = function add(this: SoundManagerLike, key: string, volume = 1, loop?: boolean, connect?: boolean) {
    const sound = upstreamAdd.call(this, key, volume, loop, connect);
    base.set(sound, volume);
    sound.volume = level(sound);
    // Sound text cues (#95) hear effects only; a listener's error never stops the sound.
    if (onEffect && !isMusic(key)) {
      try {
        onEffect(key);
      } catch {
        /* ignored */
      }
    }
    return sound;
  };
  const apply = (next: AudioMix) => {
    mix = clampMix(next);
    manager.mute = mix.muted;
    for (const sound of manager._sounds ?? []) if (base.has(sound)) sound.volume = level(sound);
  };
  apply(mix);
  return { apply };
}
