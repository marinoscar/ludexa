/**
 * Sound text cues (#95): a short line for the sound effects that carry
 * information a player who cannot hear them would miss. Keyed by the engine's
 * sound names (code only, never the sound itself); every other sound, and all
 * music, shows nothing. The view shows a cue for a moment, never in front of
 * the hero, and only while the player has switched cues on.
 */
export const SOUND_CUES: Readonly<Record<string, string>> = {
  Footsteps: 'Footsteps: a guard is near',
  Danger: 'Danger',
  UnsheatheSword: 'A sword is drawn',
  SwordClash: 'Swords clash',
  StabbedByOpponent: 'You were hit',
  FloorButton: 'A floor button clicks',
  GateRising: 'A gate opens',
  GateComingDownSlow: 'A gate is closing',
  GateReachesBottomClang: 'A gate shut',
  ExitDoorOpening: 'The exit door opens',
  LooseFloorLands: 'A loose floor fell',
  FallingFloorLands: 'A loose floor fell',
  SpikedBySpikes: 'Spikes',
  ImpaledBySpikes: 'Spikes',
  HalvedByChopper: 'A blade',
  SlicerBladesClash: 'A blade snaps',
  DrinkPotionGlugGlug: 'You drink a potion',
  Beep: 'Beep',
};

/** The text for a sound, or null for a sound that needs none. */
export function cueFor(key: string): string | null {
  return Object.prototype.hasOwnProperty.call(SOUND_CUES, key) ? SOUND_CUES[key]! : null;
}

/** How long a cue stays on screen. */
export const CUE_MS = 2500;
