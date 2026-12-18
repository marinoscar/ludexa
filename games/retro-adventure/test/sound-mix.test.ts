import { describe, expect, it } from 'vitest';
import { clampMix, isMusicPath, mixSounds, type SoundLike, type SoundManagerLike } from '../src/runtime/sound-mix';

function manager(): SoundManagerLike & { _sounds: SoundLike[] } {
  const m = {
    mute: false,
    _sounds: [] as SoundLike[],
    add(key: string, volume = 1) {
      const s = { key, volume };
      m._sounds.push(s);
      return s;
    },
  };
  return m;
}

describe('the sound mix (#93)', () => {
  it('knows music by its folder', () => {
    expect(isMusicPath('assets/music/01_theme.mp3')).toBe(true);
    expect(isMusicPath('music/x.wav')).toBe(true);
    expect(isMusicPath('assets/sound/step.wav')).toBe(false);
    expect(isMusicPath('assets/musician.wav')).toBe(false);
  });

  it('clamps bad values to the defaults or the range', () => {
    expect(clampMix({ muted: 'yes' as unknown as boolean, music: 2, effects: Number.NaN })).toEqual({ muted: false, music: 1, effects: 1 });
    expect(clampMix(null)).toEqual({ muted: false, music: 1, effects: 1 });
    expect(clampMix({ music: -1, effects: 0.3 })).toEqual({ muted: false, music: 0, effects: 0.3 });
  });

  it('gives each new sound its category volume, moves playing sounds on a change, and mutes', () => {
    const m = manager();
    const mixer = mixSounds(m, (key) => key === 'Theme', { muted: false, music: 0.5, effects: 0.25 });
    const theme = m.add('Theme', 0.8);
    const step = m.add('Step');
    expect(theme.volume).toBeCloseTo(0.4);
    expect(step.volume).toBeCloseTo(0.25);
    mixer.apply({ muted: true, music: 1, effects: 0 });
    expect(m.mute).toBe(true);
    expect(theme.volume).toBeCloseTo(0.8);
    expect(step.volume).toBe(0);
    mixer.apply({ muted: false, music: 1, effects: 1 });
    expect(m.mute).toBe(false);
    expect(step.volume).toBe(1);
  });
});
