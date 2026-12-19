/**
 * Retro Adventure's pack type (#145, #160), for building a pack: the CLI and
 * the server. The game itself never imports it (only the package's main
 * entry), so its file names stay out of the web build.
 */
import { contentProblem } from './content-check.js';
import { isSafePackPath, PACK_EXTENSIONS, PACK_FORMAT, PACK_LIMITS } from './manifest.js';
import type { PackType } from './pack-type.js';
import { provides, REQUIRED_ASSETS } from './retro-adventure.js';
import { validatePackArchive } from './validate.js';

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
  validateBuilt: async (archive) => {
    await validatePackArchive(archive);
  },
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
