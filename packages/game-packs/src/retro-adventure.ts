import { contentProblem } from './content-check.js';
import { isSafePackPath, PACK_EXTENSIONS, PACK_FORMAT, PACK_LIMITS } from './manifest.js';
import type { PackType } from './pack-type.js';

/**
 * The files every pack must hold for the engine to start (#96): the names the
 * engine loads, read from its code (never from a restricted file), the same as
 * the bundled practice pack's apart from its level maps. Each level the
 * manifest lists also needs `assets/maps/level<N>.json`. A unit test checks
 * this list against the practice pack's manifest.
 */
export const REQUIRED_ASSETS: readonly string[] = [
  'assets/anims/fighter.json',
  'assets/anims/kid.json',
  'assets/anims/mouse.json',
  'assets/anims/princess.json',
  'assets/anims/shadow.json',
  'assets/anims/sword.json',
  'assets/anims/vizier.json',
  'assets/font/prince.fnt',
  'assets/font/prince_0.png',
  'assets/gfx/cover.png',
  'assets/gfx/cutscene.json',
  'assets/gfx/cutscene.png',
  'assets/gfx/dungeon.json',
  'assets/gfx/dungeon.png',
  'assets/gfx/fatguard.json',
  'assets/gfx/fatguard.png',
  'assets/gfx/general.json',
  'assets/gfx/general.png',
  'assets/gfx/guard-1.json',
  'assets/gfx/guard-1.png',
  'assets/gfx/guard-2.json',
  'assets/gfx/guard-2.png',
  'assets/gfx/guard-3.json',
  'assets/gfx/guard-3.png',
  'assets/gfx/guard-4.json',
  'assets/gfx/guard-4.png',
  'assets/gfx/guard-5.json',
  'assets/gfx/guard-5.png',
  'assets/gfx/guard-6.json',
  'assets/gfx/guard-6.png',
  'assets/gfx/guard-7.json',
  'assets/gfx/guard-7.png',
  'assets/gfx/jaffar.json',
  'assets/gfx/jaffar.png',
  'assets/gfx/kid.json',
  'assets/gfx/kid.png',
  'assets/gfx/mouse.json',
  'assets/gfx/mouse.png',
  'assets/gfx/palace.json',
  'assets/gfx/palace.png',
  'assets/gfx/princess.json',
  'assets/gfx/princess.png',
  'assets/gfx/shadow.json',
  'assets/gfx/shadow.png',
  'assets/gfx/skeleton.json',
  'assets/gfx/skeleton.png',
  'assets/gfx/sword.json',
  'assets/gfx/sword.png',
  'assets/gfx/title.json',
  'assets/gfx/title.png',
  'assets/gfx/vizier.json',
  'assets/gfx/vizier.png',
  'assets/music/01_Prologue_A.wav',
  'assets/music/02_Prologue_B.wav',
  'assets/music/03_Princess.wav',
  'assets/music/04_Jaffar.wav',
  'assets/music/05_Heartbeat.wav',
  'assets/music/06_Danger.wav',
  'assets/music/07_Accident.wav',
  'assets/music/08_Potion_1.wav',
  'assets/music/09_Victory.wav',
  'assets/music/11_Prince.wav',
  'assets/music/12_Heartbeat_2.wav',
  'assets/music/13_Heroic_Death.wav',
  'assets/music/14_Potion_2.wav',
  'assets/music/15_The_Shadow.wav',
  'assets/music/16_Float.wav',
  'assets/music/17_Timer.wav',
  'assets/music/18_Tragic_End.wav',
  'assets/music/19_Jaffar_2.wav',
  'assets/music/20_Jaffar_Dead.wav',
  'assets/music/21_Embrace.wav',
  'assets/music/22_Epilogue.wav',
  'assets/sfx/01_Free_fall_land.wav',
  'assets/sfx/02_Loose_floor_lands.wav',
  'assets/sfx/03_Loose_floor_shakes.wav',
  'assets/sfx/04_Gate_coming_down_slow.wav',
  'assets/sfx/05_Gate_rising.wav',
  'assets/sfx/06_Gate_reaches_bottom_clang.wav',
  'assets/sfx/07_Gate_stops_at_top.wav',
  'assets/sfx/08_Bump_into_wall_soft.wav',
  'assets/sfx/09_Bump_into_wall_hard.wav',
  'assets/sfx/10_Sword_clash.wav',
  'assets/sfx/11_Stab_air.wav',
  'assets/sfx/12_Stab_opponent.wav',
  'assets/sfx/13_Stabbed_by_opponent.wav',
  'assets/sfx/14_Medium_landing_oof.wav',
  'assets/sfx/15_Soft_landing.wav',
  'assets/sfx/16_Unsheathe_sword.wav',
  'assets/sfx/17_Loose_floor_shakes_3.wav',
  'assets/sfx/18_Loose_floor_shakes_2.wav',
  'assets/sfx/19_Floor_button.wav',
  'assets/sfx/20_Footsteps.wav',
  'assets/sfx/21_Bones_leap_to_life.wav',
  'assets/sfx/22_Mirror.wav',
  'assets/sfx/23_Halved_by_chopper.wav',
  'assets/sfx/24_Slicer_blades_clash.wav',
  'assets/sfx/25_Hard_landing_splat.wav',
  'assets/sfx/26_Impaled_by_spikes.wav',
  'assets/sfx/27_Door_squeak.wav',
  'assets/sfx/28_Falling_floor_lands.wav',
  'assets/sfx/29_Entrance_door_closes.wav',
  'assets/sfx/30_Exit_door_opening.wav',
  'assets/sfx/31_Drink_potion_glug_glug.wav',
  'assets/sfx/32_Beep.wav',
  'assets/sfx/33_Spiked_by_spikes.wav',
];

export const levelMapPath = (level: number): string => `assets/maps/level${level}.json`;

/** Sound formats the engine plays for one sound name (`resolveAudio` in `runtime/loader-bridge.ts`). */
export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg'] as const;

/**
 * Whether `listed` provides the required `path`. A sound is provided by the same
 * name in any of {@link AUDIO_EXTENSIONS}: the practice pack ships WAV, the
 * original game's files are MP3 (#145), and the engine plays either.
 */
export function provides(listed: ReadonlySet<string>, path: string): boolean {
  if (listed.has(path)) return true;
  const audio = /^(assets\/(?:music|sfx)\/.+)\.(wav|mp3|ogg)$/.exec(path);
  return audio !== null && AUDIO_EXTENSIONS.some((ext) => listed.has(`${audio[1]}.${ext}`));
}

/** Upstream folders that are not game content: the web page's own files, and community levels (#145). */
const SKIPPED_FOLDERS = ['assets/web/', 'assets/maps/custom/'];

/**
 * Retro Adventure's pack type (#145, #160): the PrinceJS `assets/` folder, its
 * images, data, font and sounds, with one `pack.json`. The importer
 * (`validatePackArchive`) is the device's judge of the same rules.
 */
export const retroAdventurePackType: PackType = {
  id: 'retro-adventure',
  format: PACK_FORMAT,
  kind: 'personal',
  allowedExtensions: PACK_EXTENSIONS,
  limits: { files: PACK_LIMITS.files, fileBytes: PACK_LIMITS.fileBytes, totalBytes: PACK_LIMITS.totalBytes },
  landmarks: ['assets/maps/level1.json', 'assets/gfx/kid.png'],
  requiredFiles: REQUIRED_ASSETS,
  defaults: { id: 'prince-of-persia', title: 'Prince of Persia', version: '1.0.0' },
  select(path) {
    if (!path.startsWith('assets/') || SKIPPED_FOLDERS.some((folder) => path.startsWith(folder))) return false;
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    return (PACK_EXTENSIONS as readonly string[]).includes(ext);
  },
  isSafePath: isSafePackPath,
  provides,
  checkContent: contentProblem,
  describe(paths) {
    const levels = paths
      .map((path) => /^assets\/maps\/level(\d+)\.json$/.exec(path))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => Number(match[1]))
      .filter((n) => n >= 1 && n <= PACK_LIMITS.levels)
      .sort((a, b) => a - b)
      .map((number) => ({ number, name: `Level ${number}` }));
    return { levels };
  },
};
