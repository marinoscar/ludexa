/**
 * Reading and writing a campaign save (#84). Version 2 (#90) added the active
 * clock and the mode's rules, version 3 (#91) the content binding and the
 * checkpoint kind; `migrateCampaign` upgrades an older save one step at a time.
 * A save from a newer version is refused (the SDK sets it aside, never deletes
 * it). A later shape adds a step here and bumps `SAVE_SCHEMA_VERSION`.
 */
import { decodeState, InvalidStateError } from '@ludexa/game-sdk';
import { GAME_ID, isAdventureMode, isCampaignState, rulesFor, SAVE_SCHEMA_VERSION, type CampaignState } from './state';

/** A JSON-safe copy (the state holds only numbers, strings, booleans, null and the rules). */
export function serializeCampaign(state: CampaignState): unknown {
  return { ...state, rules: { ...state.rules } };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Version 1 → 2 (#90): its time was never kept, so it starts from zero; the mode's default rules. */
function v1to2(v1: Record<string, unknown>): Record<string, unknown> {
  if (!isAdventureMode(v1.mode)) return v1;
  const played = typeof v1.moves === 'number' && v1.moves > 0;
  return { ...v1, elapsedMs: 0, clockStarted: played, rules: { ...rulesFor(v1.mode) } };
}

/**
 * Version 2 → 3 (#91): the content and engine were not recorded, so the campaign binds to
 * the content it next starts with; it reached at least its current level.
 */
function v2to3(v2: Record<string, unknown>): Record<string, unknown> {
  return { ...v2, contentPackId: null, contentVersion: null, engineVersion: null, checkpointKind: 'level-start', highestLevel: v2.level };
}

const STEPS: Record<number, (save: Record<string, unknown>) => Record<string, unknown>> = { 1: v1to2, 2: v2to3 };

/** Upgrades an older save to the current shape, one version at a time; the result is validated afterwards. */
export function migrateCampaign(data: unknown, fromVersion: number): unknown {
  if (!Number.isInteger(fromVersion) || fromVersion < 1 || fromVersion >= SAVE_SCHEMA_VERSION) {
    throw new InvalidStateError(`No migration from save schema version ${fromVersion}`, GAME_ID);
  }
  if (!isRecord(data)) return data;
  let save = data;
  for (let v = fromVersion; v < SAVE_SCHEMA_VERSION; v += 1) save = STEPS[v]!(save);
  return save;
}

/** Read a save written with `version`; throws `InvalidStateError` when it is not a campaign. */
export function deserializeCampaign(data: unknown, version: number): CampaignState {
  return decodeState<CampaignState>({ validate: isCampaignState, migrate: migrateCampaign }, data, version, SAVE_SCHEMA_VERSION, GAME_ID);
}
