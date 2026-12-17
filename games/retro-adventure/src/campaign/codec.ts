/**
 * Reading and writing a campaign save (#84). Version 2 (#90) added the active
 * clock and the mode's rules; a version 1 save is upgraded by `migrateCampaign`
 * (its time was never kept, so it starts from zero, and its rules are the
 * mode's defaults). A later shape adds a step here and bumps `SAVE_SCHEMA_VERSION`.
 */
import { decodeState, InvalidStateError } from '@ludexa/game-sdk';
import { GAME_ID, isAdventureMode, isCampaignState, rulesFor, SAVE_SCHEMA_VERSION, type CampaignState } from './state';

/** A JSON-safe copy (the state holds only numbers, strings, booleans, null and the rules). */
export function serializeCampaign(state: CampaignState): unknown {
  return { ...state, rules: { ...state.rules } };
}

/** Upgrades an older save to the current shape; the result is validated afterwards. */
export function migrateCampaign(data: unknown, fromVersion: number): unknown {
  if (fromVersion !== 1) throw new InvalidStateError(`No migration from save schema version ${fromVersion}`, GAME_ID);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return data;
  const v1 = data as Record<string, unknown>;
  if (!isAdventureMode(v1.mode)) return data;
  const played = typeof v1.moves === 'number' && v1.moves > 0;
  return { ...v1, elapsedMs: 0, clockStarted: played, rules: { ...rulesFor(v1.mode) } };
}

/** Read a save written with `version`; throws `InvalidStateError` when it is not a campaign. */
export function deserializeCampaign(data: unknown, version: number): CampaignState {
  return decodeState<CampaignState>({ validate: isCampaignState, migrate: migrateCampaign }, data, version, SAVE_SCHEMA_VERSION, GAME_ID);
}
