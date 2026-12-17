/**
 * Retro Adventure (epic #75): the PrinceJS cinematic platformer hosted as a
 * Ludexa game. This entry exposes the legacy runtime layer (#80); the game
 * module and its registry entry arrive with #82.
 */
export { mountLegacySession, LEGACY_STATES, type LegacySession, type MountOptions, type Renderer } from './runtime/legacy-runtime';
export {
  createActiveClock,
  createHost,
  type ActiveClock,
  type AdventureAction,
  type EdgeAction,
  type EntryState,
  type HeldAction,
  type InputReader,
  type LegacyConfig,
  type LegacyEvent,
  type LegacyHost,
} from './runtime/host';
export { preparePack, PackPrepareError, type PackSource, type PreparedPack } from './runtime/pack';
export { createScheduler, type PausableScheduler } from './runtime/scheduler';
export { loadLegacyLibraries, PHASER_VERSION } from './runtime/legacy';
