/**
 * `@ludexa/game-packs` (#160): the one place that knows what a game pack is.
 * Pure TypeScript (no Node, no DOM, no framework). This main entry is the
 * reading side a game uses on the device: the strict ZIP reader, the manifest
 * and the importer's checks. `@ludexa/game-packs/build` adds the pack types,
 * their registry, the builder and the ZIP writer (still pure);
 * `@ludexa/game-packs/node` adds Node's hashing, deflate and folder reading for
 * the CLI and the API.
 */
export { contentProblem } from './content-check.js';
export { isSafePackPath, PACK_EXTENSIONS, PACK_FORMAT, PACK_LIMITS, PackManifestError, parsePackManifest, verifyPackFile, webCryptoSha256 } from './manifest.js';
export type { PackFileEntry, PackManifest, PackManifestErrorCode, Sha256 } from './manifest.js';
export { AUDIO_EXTENSIONS, levelMapPath, provides, REQUIRED_ASSETS } from './retro-adventure.js';
export { ARCHIVE_LIMITS, IMPORT_ERROR_TEXT, PackImportError, validatePackArchive } from './validate.js';
export type { PackImportErrorCode, ValidatedPack, ValidateOptions } from './validate.js';
export { DOS_ARCHIVE_LIMITS, DOS_PACK_FORMAT, DOS_PACK_LIMITS, DosPackError, findDosGames, isSafeDosPath, parseDosPackManifest, readDosGameFiles, validateDosPack } from './dos-games.js';
export type { DosGame, DosPackErrorCode, DosPackFile, DosPackManifest } from './dos-games.js';
export { CollectionPackError, readCollectionFile, readCollectionFolder, validateCollectionPack } from './collection.js';
export type { CollectionFile, CollectionPackErrorCode } from './collection.js';
export { DOOM_ARCHIVE_LIMITS, DOOM_GAMES, DOOM_PACK_FORMAT, DOOM_PACK_LIMITS, findDoomGames, isSafeDoomPath, parseDoomPackManifest, validateDoomPack } from './doom.js';
export type { DoomGame, DoomPackManifest } from './doom.js';
export { findScummvmGames, inGameDir, isSafeScummvmPath, parseScummvmPackManifest, SCUMMVM_ARCHIVE_LIMITS, SCUMMVM_GAMES, SCUMMVM_PACK_FORMAT, SCUMMVM_PACK_LIMITS, validateScummvmPack } from './scummvm.js';
export type { ScummvmGame, ScummvmPackManifest } from './scummvm.js';
export { crc32, isPlainZipName, listZip, readZipEntry, ZipError } from './zip-read.js';
export type { ZipEntry, ZipErrorCode, ZipLimits } from './zip-read.js';
