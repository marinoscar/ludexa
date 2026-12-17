/**
 * Reading and writing a campaign save (#84). Version 1 is the first; a later
 * shape adds a `migrate` step here and bumps `SAVE_SCHEMA_VERSION`.
 */
import { decodeState } from '@ludexa/game-sdk';
import { GAME_ID, isCampaignState, SAVE_SCHEMA_VERSION, type CampaignState } from './state';

/** A JSON-safe copy (the state holds only numbers, strings and null). */
export function serializeCampaign(state: CampaignState): unknown {
  return { ...state };
}

/** Read a save written with `version`; throws `InvalidStateError` when it is not a campaign. */
export function deserializeCampaign(data: unknown, version: number): CampaignState {
  return decodeState<CampaignState>({ validate: isCampaignState }, data, version, SAVE_SCHEMA_VERSION, GAME_ID);
}
